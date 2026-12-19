// Custom (tkstang/voice): `get_activity`, ported from Switchboard src/core/voice/activity.ts at
// 782442c onto the page's reads. See fork/features/voice.md.
import {
  excerptBudget,
  excerpts,
  field,
  type ExcerptBudget,
  type ExcerptView,
} from "./fields.logic";
import type { HandleTable } from "./handles.logic";
import { objectArgs, overlap, words, type Coverage, type VoiceToolError } from "./readTools.logic";
import type {
  VoiceReadFailure,
  VoiceReads,
  VoiceThreadItem,
  VoiceThreadKind,
  VoiceThreadState,
} from "./voiceReads.logic";
import { parseWindow, resolveWindow, type ResolvedWindow } from "./window.logic";

/**
 * Which threads were active comes from the shells; what happened in them from one projection read
 * each, counting only entries inside the window. A projection keeps the newest turn items and
 * collapses long work groups, so a thread counts as read in full only when its turn items show it
 * (`holdsWindow`); otherwise it is named as possibly missing activity.
 */
export const ACTIVITY_MAX_THREADS = 40;
export const ACTIVITY_READS_PER_MACHINE = 4;
export const ACTIVITY_READ_TIMEOUT_MS = 5_000;
const FILTER_LIMIT = 200;
const TOOL_TYPES: ReadonlySet<string> = new Set([
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "dynamic_tool",
  "subagent",
]);

export interface ActivityOptions {
  readonly now: number;
  readonly timeZone: string;
  readonly maxThreads?: number;
  readonly readsPerMachine?: number;
  readonly readTimeoutMs?: number;
}

export interface ThreadActivity {
  readonly handle: string;
  readonly title: string;
  readonly project?: string;
  readonly machine: string;
  readonly status: VoiceThreadKind;
  readonly lastActivityAt: string;
  /** Entries inside the window only. */
  readonly counts: {
    readonly messages: number;
    readonly runsCompleted: number;
    readonly questionsAsked: number;
    readonly questionsAnswered: number;
    readonly toolCalls: number;
  };
  /** The last 2 assistant messages in the window, bounded and redacted. */
  readonly excerpts: readonly ExcerptView[];
  /** T3 may not have sent all of this window's activity. */
  readonly historyIncomplete?: true;
}

export interface ActivityGaps {
  readonly machines: readonly string[];
  readonly truncated: number;
  readonly failedReads: number;
  readonly unread: number;
  readonly historyIncomplete: number;
}

export interface ActivityResult {
  readonly window: ResolvedWindow;
  /** Most recent first. */
  readonly threads: readonly ThreadActivity[];
  readonly coverage: Coverage;
  /** Present unless coverage is full: speak it. */
  readonly coverageSentence?: string;
  readonly gaps: ActivityGaps;
}

interface Candidate {
  readonly item: VoiceThreadItem;
  readonly recent: number;
}

type ReadResult = VoiceThreadState | VoiceReadFailure | "timeout";

export async function getActivity(
  input: unknown,
  reads: VoiceReads,
  handles: HandleTable,
  options: ActivityOptions,
): Promise<ActivityResult | VoiceToolError> {
  const args = objectArgs(input, ["window", "machine", "project"]);
  const window = parseWindow(args?.window);
  const machine = optionalFilter(args?.machine);
  const project = optionalFilter(args?.project);
  if (window === undefined || machine === null || project === null) {
    return { error: "input-invalid" };
  }
  const resolved = resolveWindow(window, options);
  const start = Date.parse(resolved.start);
  const end = Date.parse(resolved.end);
  const machineMatches = (label: string) =>
    machine === undefined || label.toLowerCase() === machine.toLowerCase();
  const projectMatches = (title: string | undefined) =>
    project === undefined || overlap(words(project), words(title ?? "")) === words(project).length;

  const machines = reads.machines().filter((entry) => machineMatches(entry.label));
  const missed = machines.filter((entry) => !entry.connected && !entry.expectedOffline);
  const anyRead = machines.some((entry) => entry.connected);
  const candidates: Candidate[] = [];
  for (const item of reads.items()) {
    const recent = latest(item.updatedAt, item.latestRunCompletedAt);
    if (
      machineMatches(item.machine) &&
      projectMatches(item.project) &&
      recent >= start &&
      time(item.createdAt) < end
    ) {
      candidates.push({ item, recent });
    }
  }
  const maxThreads = options.maxThreads ?? ACTIVITY_MAX_THREADS;
  const chosen = candidates.toSorted((a, b) => b.recent - a.recent).slice(0, maxThreads);
  const states = await readAll(reads, chosen, {
    perMachine: options.readsPerMachine ?? ACTIVITY_READS_PER_MACHINE,
    timeoutMs: options.readTimeoutMs ?? ACTIVITY_READ_TIMEOUT_MS,
  });

  const budget = excerptBudget("activityExcerpt");
  const threads: ThreadActivity[] = [];
  let failedReads = 0;
  let unread = 0;
  let historyIncomplete = 0;
  chosen.forEach((candidate, index) => {
    const state = states[index];
    if (state === undefined) {
      unread += 1;
      return;
    }
    if (typeof state === "string") {
      failedReads += 1;
      return;
    }
    const activity = threadActivity(candidate, state, { start, end, handles, budget });
    if (activity === undefined) return;
    if (activity.historyIncomplete === true) historyIncomplete += 1;
    threads.push(activity);
  });

  const gaps: ActivityGaps = {
    machines: missed.map((entry) => field("machine", entry.label)),
    truncated: candidates.length - chosen.length,
    failedReads,
    unread,
    historyIncomplete,
  };
  const coverage: Coverage = !anyRead
    ? "none"
    : gaps.machines.length > 0 ||
        gaps.truncated > 0 ||
        failedReads > 0 ||
        unread > 0 ||
        historyIncomplete > 0
      ? "partial"
      : "full";
  const sentence = activityCoverageSentence(coverage, gaps, maxThreads);
  return {
    window: resolved,
    threads,
    coverage,
    ...(sentence === undefined ? {} : { coverageSentence: sentence }),
    gaps,
  };
}

function threadActivity(
  candidate: Candidate,
  state: VoiceThreadState,
  context: {
    readonly start: number;
    readonly end: number;
    readonly handles: HandleTable;
    readonly budget: ExcerptBudget;
  },
): ThreadActivity | undefined {
  const { start, end } = context;
  const inWindow = (at: string | undefined) => {
    const ms = time(at);
    return ms >= start && ms < end;
  };
  const messages = state.messages.filter((message) => inWindow(message.at));
  const counts = {
    messages: messages.length,
    runsCompleted: state.runs.filter((run) => inWindow(run.completedAt)).length,
    questionsAsked: state.questions.filter((question) => inWindow(question.createdAt)).length,
    questionsAnswered: state.questions.filter((question) => inWindow(question.resolvedAt)).length,
    toolCalls: state.items.filter((item) => TOOL_TYPES.has(item.type) && inWindow(item.at)).length,
  };
  const created = time(candidate.item.createdAt);
  const incomplete = !holdsWindow(state, Number.isNaN(created) ? start : Math.max(start, created));
  const active =
    counts.messages +
      counts.runsCompleted +
      counts.questionsAsked +
      counts.questionsAnswered +
      counts.toolCalls >
    0;
  if (!active && !incomplete) return undefined;
  const { item } = candidate;
  return {
    handle: context.handles.handle(item.key),
    title: field("title", item.title),
    ...(item.project === undefined ? {} : { project: field("project", item.project) }),
    machine: field("machine", item.machine),
    status: item.kind,
    lastActivityAt: new Date(candidate.recent).toISOString(),
    counts,
    excerpts: excerpts(
      "activityExcerpt",
      messages.filter((message) => message.role === "assistant"),
      context.budget,
    ),
    ...(incomplete ? { historyIncomplete: true as const } : {}),
  };
}

/**
 * Whether the projection holds every turn item from `from` (the later of the thread's creation
 * and the window's start) on: no collapsed group, and a held turn item at or before `from`, or
 * the prompt of the thread's first run. Anything else may over-report, never under-report.
 */
export function holdsWindow(state: VoiceThreadState, from: number): boolean {
  const items = state.items.filter((item) => item.type !== "run_interrupt_request");
  if (items.length === 0) return state.runs.length === 0 && state.messages.length === 0;
  if (items.some((item) => item.collapsed)) return false;
  const first = state.runs.find((run) => run.ordinal === 1);
  return items.some(
    (item) =>
      time(item.at) <= from ||
      (first !== undefined &&
        item.type === "user_message" &&
        item.messageId === first.userMessageId),
  );
}

/**
 * Reads still in flight per machine, across calls: a read past its timeout keeps its slot until
 * the RPC settles, since it can't be cancelled.
 */
const inFlight = new Map<string, number>();

async function readAll(
  reads: VoiceReads,
  candidates: readonly Candidate[],
  options: { readonly perMachine: number; readonly timeoutMs: number },
): Promise<Array<ReadResult | undefined>> {
  const results = Array.from<ReadResult | undefined>({ length: candidates.length });
  const byMachine = new Map<string, number[]>();
  candidates.forEach((candidate, index) => {
    const queue = byMachine.get(candidate.item.environmentId) ?? [];
    queue.push(index);
    byMachine.set(candidate.item.environmentId, queue);
  });
  const lane = async (environmentId: string, queue: number[]) => {
    while (queue.length > 0 && (inFlight.get(environmentId) ?? 0) < options.perMachine) {
      const index = queue.shift() ?? 0;
      const candidate = candidates[index];
      if (candidate === undefined) continue;
      inFlight.set(environmentId, (inFlight.get(environmentId) ?? 0) + 1);
      const read = reads
        .read(environmentId, candidate.item.threadId)
        .catch(() => "thread-unavailable" as const)
        .finally(() => inFlight.set(environmentId, (inFlight.get(environmentId) ?? 1) - 1));
      results[index] = await withTimeout(read, options.timeoutMs);
    }
  };
  await Promise.all(
    [...byMachine].flatMap(([environmentId, queue]) =>
      Array.from({ length: Math.min(options.perMachine, queue.length) }, () =>
        lane(environmentId, queue),
      ),
    ),
  );
  return results;
}

async function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** One sentence naming every gap, or nothing when coverage is full. */
export function activityCoverageSentence(
  coverage: Coverage,
  gaps: ActivityGaps,
  maxThreads: number,
): string | undefined {
  if (coverage === "full") return undefined;
  const parts: string[] = [];
  if (gaps.machines.length > 0) parts.push(`couldn't reach ${gaps.machines.join(", ")}`);
  if (gaps.truncated > 0)
    parts.push(
      `${gaps.truncated} more active ${plural(gaps.truncated, "thread")} left out (the most recent ${maxThreads} were read)`,
    );
  if (gaps.failedReads > 0)
    parts.push(`${gaps.failedReads} ${plural(gaps.failedReads, "thread")} couldn't be read`);
  if (gaps.unread > 0)
    parts.push(
      `${gaps.unread} ${plural(gaps.unread, "thread")} ${gaps.unread === 1 ? "wasn't" : "weren't"} read while earlier reads were still waiting`,
    );
  if (gaps.historyIncomplete > 0)
    parts.push(
      `${gaps.historyIncomplete} ${plural(gaps.historyIncomplete, "thread")} may have activity in this window that T3 didn't send`,
    );
  const lead =
    coverage === "none"
      ? "No T3 history could be read, so this recap is not complete"
      : "This recap is partial";
  return parts.length === 0 ? `${lead}.` : `${lead}: ${parts.join("; ")}.`;
}

function plural(count: number, noun: string) {
  return count === 1 ? noun : `${noun}s`;
}

/** An absent filter is undefined; an invalid one is null. */
function optionalFilter(value: unknown): string | undefined | null {
  if (value === undefined) return undefined;
  return typeof value === "string" && value.trim() !== "" && value.length <= FILTER_LIMIT
    ? value.trim()
    : null;
}

function latest(a: string | undefined, b: string | undefined): number {
  const times = [time(a), time(b)].filter((ms) => !Number.isNaN(ms));
  return times.length === 0 ? Number.NaN : Math.max(...times);
}

function time(value: string | undefined): number {
  return value === undefined ? Number.NaN : Date.parse(value);
}
