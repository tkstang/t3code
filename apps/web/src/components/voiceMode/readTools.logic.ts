// Custom (tkstang/voice): voice's read tools, ported from Switchboard src/core/voice/tools.ts at
// 782442c onto the page's reads. See fork/features/voice.md.
import {
  excerptBudget,
  excerpts,
  field,
  questionView,
  threadView,
  type ExcerptView,
  type QuestionView,
  type ThreadView,
} from "./fields.logic";
import type { HandleTable } from "./handles.logic";
import {
  NEEDS_YOU,
  type VoiceMachine,
  type VoiceReads,
  type VoiceThreadItem,
  type VoiceThreadKind,
} from "./voiceReads.logic";

/** Closed tool error codes; the model is told the code, never a message. */
export type VoiceToolErrorCode = "input-invalid" | "thread-not-found";

export interface VoiceToolError {
  readonly error: VoiceToolErrorCode;
}

export function isToolError(value: unknown): value is VoiceToolError {
  return typeof value === "object" && value !== null && "error" in value;
}

export type Coverage = "full" | "partial" | "none";

/**
 * The connected environments, and a sentence naming each one that couldn't be read, or nothing
 * when every environment that should be on was read. Labels are free text, so redacted.
 */
export function machineCoverage(machines: readonly VoiceMachine[]): {
  readonly coverage: Coverage;
  readonly sentence?: string;
} {
  const missed = machines.filter((machine) => !machine.connected && !machine.expectedOffline);
  if (missed.length === 0) return { coverage: "full" };
  const anyRead = machines.some((machine) => machine.connected);
  const names = missed.map((machine) => field("machine", machine.label));
  return {
    coverage: anyRead ? "partial" : "none",
    sentence: `${anyRead ? "Coverage is partial" : "Nothing could be read"}: couldn't reach ${names.join(", ")}.`,
  };
}

export const ATTENTION_DEFAULT_LIMIT = 10;
export const ATTENTION_MAX_LIMIT = 20;

export interface AttentionResult {
  /** Needs-you threads, then stopped ones (failed or usage-limited), together at most `limit`. */
  readonly needsYou: readonly ThreadView[];
  readonly blocked: readonly ThreadView[];
  readonly counts: {
    readonly needsYou: number;
    readonly blocked: number;
    readonly finished: number;
    readonly working: number;
  };
  readonly coverage: Coverage;
  /** Present unless coverage is full: speak it. */
  readonly coverageSentence?: string;
}

const RANK: Record<VoiceThreadKind, number> = {
  approval: 0,
  input: 0,
  request: 1,
  failed: 2,
  limited: 3,
  finished: 4,
  working: 5,
  quiet: 6,
};

const bySince = (a: VoiceThreadItem, b: VoiceThreadItem) =>
  RANK[a.kind] - RANK[b.kind] || (a.since ?? a.updatedAt).localeCompare(b.since ?? b.updatedAt);

export function getAttention(
  input: unknown,
  reads: Pick<VoiceReads, "items" | "machines">,
  handles: HandleTable,
): AttentionResult | VoiceToolError {
  const args = objectArgs(input, ["limit"]);
  const limit = optionalInteger(args?.limit, 1, ATTENTION_MAX_LIMIT, ATTENTION_DEFAULT_LIMIT);
  if (args === undefined || limit === undefined) return { error: "input-invalid" };
  const items = reads.items();
  const needsYou = items.filter((item) => NEEDS_YOU.has(item.kind)).toSorted(bySince);
  const stopped = items
    .filter((item) => item.kind === "failed" || item.kind === "limited")
    .toSorted(bySince);
  const shown = needsYou.slice(0, limit);
  const view = (item: VoiceThreadItem) => threadView(item, handles.handle(item.key));
  const { coverage, sentence } = machineCoverage(reads.machines());
  return {
    needsYou: shown.map(view),
    blocked: stopped.slice(0, limit - shown.length).map(view),
    counts: {
      needsYou: needsYou.length,
      blocked: stopped.length,
      finished: items.filter((item) => item.kind === "finished").length,
      working: items.filter((item) => item.kind === "working").length,
    },
    coverage,
    ...(sentence === undefined ? {} : { coverageSentence: sentence }),
  };
}

export const FIND_MAX_CANDIDATES = 5;
const DESCRIPTION_LIMIT = 200;
/** A message-text match ranks below any title, project or machine word. */
const SEARCH_HIT_SCORE = 0.5;

export interface FindThreadsResult {
  /** Best first: word overlap, then a message match, then attention, then recency. */
  readonly candidates: readonly ThreadView[];
  /** More than one candidate shares the best score: ask which. */
  readonly ambiguous: boolean;
  /** Environments whose messages couldn't be searched. */
  readonly coverageSentence?: string;
}

const STOP_WORDS: ReadonlySet<string> = new Set([
  "a",
  "about",
  "an",
  "and",
  "for",
  "in",
  "is",
  "it",
  "of",
  "on",
  "one",
  "session",
  "status",
  "the",
  "thread",
  "to",
  "what",
  "whats",
  "with",
]);

export async function findThreads(
  input: unknown,
  reads: VoiceReads,
  handles: HandleTable,
): Promise<FindThreadsResult | VoiceToolError> {
  const args = objectArgs(input, ["description", "limit"]);
  const description = args?.description;
  const limit = optionalInteger(args?.limit, 1, FIND_MAX_CANDIDATES, FIND_MAX_CANDIDATES);
  if (
    typeof description !== "string" ||
    description.trim() === "" ||
    description.length > DESCRIPTION_LIMIT ||
    limit === undefined
  ) {
    return { error: "input-invalid" };
  }
  const wanted = words(description);
  const items = reads.items();
  const machines = reads.machines().filter((machine) => machine.connected);
  // T3 matches message text only for a word of three or more letters.
  const searchable = wanted.some((word) => word.length >= 3);
  const searched = searchable
    ? await Promise.all(
        machines.map(async (machine) => ({
          machine,
          result: await reads
            .search(machine.environmentId, description.trim())
            .catch(() => "unavailable" as const),
        })),
      )
    : [];
  const hits = new Set<string>();
  const failed: string[] = [];
  for (const { machine, result } of searched) {
    if (result === "unavailable") failed.push(field("machine", machine.label));
    else for (const match of result) hits.add(`${machine.environmentId}:${match.threadId}`);
  }
  const scored = items
    .map((item) => ({
      item,
      score: overlap(wanted, itemWords(item)) + (hits.has(item.key) ? SEARCH_HIT_SCORE : 0),
    }))
    .filter((entry) => entry.score > 0)
    .toSorted(
      (a, b) =>
        b.score - a.score ||
        RANK[a.item.kind] - RANK[b.item.kind] ||
        Date.parse(b.item.updatedAt) - Date.parse(a.item.updatedAt),
    );
  const ambiguous = scored.length > 1 && scored[0]?.score === scored[1]?.score;
  return {
    // A tie needs at least two choices even when the requested limit is one.
    candidates: scored
      .slice(0, ambiguous ? Math.max(2, limit) : limit)
      .map(({ item }) => threadView(item, handles.handle(item.key))),
    ambiguous,
    ...(failed.length === 0
      ? {}
      : { coverageSentence: `Messages on ${failed.join(", ")} couldn't be searched.` }),
  };
}

/** Lower-case words of two or more characters, stop words dropped. */
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((word) => word.length >= 2 && !STOP_WORDS.has(word));
}

function itemWords(item: VoiceThreadItem): string[] {
  return [...words(item.title), ...words(item.project ?? ""), ...words(item.machine)];
}

/**
 * How many wanted words the item has: equal, or one a prefix of the other when both have at least
 * four letters ("webhook" and "webhooks").
 */
export function overlap(wanted: readonly string[], have: readonly string[]): number {
  return wanted.filter((word) =>
    have.some(
      (candidate) =>
        candidate === word ||
        (Math.min(word.length, candidate.length) >= 4 &&
          (candidate.startsWith(word) || word.startsWith(candidate))),
    ),
  ).length;
}

export interface ThreadStatusResult {
  readonly thread: ThreadView;
  readonly lastActivityAt: string;
  /** A question with its text and options, or, for an approval, only that it needs Thomas in T3. */
  readonly pending?:
    | { readonly kind: "question"; readonly questions: readonly QuestionView[] }
    | { readonly kind: "needs-you-in-app" };
  /** The last 3 user or assistant messages, bounded and redacted. */
  readonly excerpts: readonly ExcerptView[];
  readonly excerptsUnavailable?: "thread-unavailable";
}

export const HANDLE_PATTERN = /^t[1-9]\d{0,5}$/u;

/** The item a handle this session issued names, if it still exists. */
export function itemOfHandle(
  handle: unknown,
  items: readonly VoiceThreadItem[],
  handles: HandleTable,
): VoiceThreadItem | VoiceToolError {
  if (typeof handle !== "string" || !HANDLE_PATTERN.test(handle)) return { error: "input-invalid" };
  const key = handles.itemKey(handle);
  const item = key === undefined ? undefined : items.find((candidate) => candidate.key === key);
  return item ?? { error: "thread-not-found" };
}

export async function getThreadStatus(
  input: unknown,
  reads: VoiceReads,
  handles: HandleTable,
  /** The thread a single-thread session is about, when `thread` is left out. */
  focus?: string,
): Promise<ThreadStatusResult | VoiceToolError> {
  const args = objectArgs(input, ["thread"]);
  if (args === undefined) return { error: "input-invalid" };
  const item = itemOfHandle(args.thread ?? focus, reads.items(), handles);
  if (isToolError(item)) return item;
  const base = {
    thread: threadView(item, handles.handle(item.key)),
    lastActivityAt: item.updatedAt,
  };
  const needsYou = NEEDS_YOU.has(item.kind);
  const state = await reads
    .read(item.environmentId, item.threadId)
    .catch(() => "thread-unavailable" as const);
  if (typeof state === "string") {
    return {
      ...base,
      ...(needsYou ? { pending: { kind: "needs-you-in-app" as const } } : {}),
      excerpts: [],
      excerptsUnavailable: state,
    };
  }
  const pending = state.pending;
  return {
    ...base,
    ...(pending === undefined
      ? {}
      : {
          pending:
            pending.kind === "question"
              ? { kind: "question" as const, questions: pending.questions.map(questionView) }
              : pending,
        }),
    excerpts: excerpts("statusExcerpt", state.messages, excerptBudget("statusExcerpt")),
  };
}

/** An object with only the named keys (or nothing at all), else undefined. */
export function objectArgs(
  input: unknown,
  allowed: readonly string[],
): Record<string, unknown> | undefined {
  if (input === undefined) return {};
  if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined;
  const record = input as Record<string, unknown>;
  return Object.keys(record).every((key) => allowed.includes(key)) ? record : undefined;
}

function optionalInteger(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number | undefined {
  if (value === undefined) return fallback;
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
    ? value
    : undefined;
}
