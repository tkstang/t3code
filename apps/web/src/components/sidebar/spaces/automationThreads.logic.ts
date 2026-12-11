/**
 * Custom (not upstream). Hide only on positive evidence: an `automation` tag, a recurring task
 * bound to the thread, or a per-run thread matching an unbound task's title that no person has
 * written in (the scheduler's prompt is not user-authored). Agent-launched threads are opt-in.
 */
import {
  resolveThreadListRowStatus,
  type ThreadListRowStatusInput,
} from "@t3tools/client-runtime/state/thread-status";
import type {
  EnvironmentId,
  OrchestrationV2ThreadShell,
  ProjectId,
  ScheduledTask,
  ThreadId,
} from "@t3tools/contracts";

import type { AutomationFilterMode } from "./sidebarSpaces.logic";

const AUTOMATION_THREAD_TAG = "automation";
/** The scheduler's message id for a run: `scheduled-task-message:<taskId>:…` (ScheduledTaskService). */
const SCHEDULED_TASK_MESSAGE_PREFIX = "scheduled-task-message:";

export type AutomationKind =
  | "tagged"
  | "scheduled-bound"
  | "scheduled-run"
  | "workflow"
  | "agent-launched";

export type AutomationTaskInput = Pick<
  ScheduledTask,
  "id" | "title" | "projectId" | "threadId" | "threadMode" | "createdAt" | "schedule"
>;

export type AutomationShellInput = Pick<
  OrchestrationV2ThreadShell,
  "id" | "projectId" | "title" | "createdBy" | "creationSource" | "createdAt"
> & {
  readonly tags?: ReadonlyArray<string> | undefined;
  readonly workflowRun?: unknown;
  readonly latestUserMessageAt?: unknown;
  /** Absent from older servers: then no thread counts as untouched. */
  readonly latestUserAuthoredMessageAt?: unknown;
  readonly latestVisibleMessage?: { readonly id: string } | null | undefined;
};

export interface AutomationTaskIndex {
  /** Threads a recurring task is bound to. */
  readonly boundThreadIds: ReadonlySet<ThreadId>;
  /** New-thread tasks by `${projectId}\n${title}`: their ids and earliest creation time. */
  readonly runTasks: ReadonlyMap<string, { readonly createdAt: number; readonly ids: string[] }>;
}

const runTitleKey = (projectId: ProjectId, title: string) => `${projectId}\n${title.trim()}`;

/**
 * Index one environment's scheduled tasks. A one-shot ("once") task bound to a thread
 * is a wake-up for that thread, not an automation, so it is left out.
 */
export function buildAutomationTaskIndex(
  tasks: ReadonlyArray<AutomationTaskInput>,
): AutomationTaskIndex {
  const boundThreadIds = new Set<ThreadId>();
  const runTasks = new Map<string, { createdAt: number; ids: string[] }>();
  for (const task of tasks) {
    if (task.threadId !== null) {
      if (task.schedule.type !== "once") boundThreadIds.add(task.threadId);
      continue;
    }
    const key = runTitleKey(task.projectId, task.title);
    const parsed = Date.parse(task.createdAt);
    const createdAt = Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY;
    const previous = runTasks.get(key);
    if (previous === undefined) runTasks.set(key, { createdAt, ids: [task.id] });
    else {
      previous.ids.push(task.id);
      previous.createdAt = Math.min(previous.createdAt, createdAt);
    }
  }
  return { boundThreadIds, runTasks };
}

export const EMPTY_AUTOMATION_TASK_INDEX: AutomationTaskIndex = {
  boundThreadIds: new Set(),
  runTasks: new Map(),
};

function toMillis(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string") return Date.parse(value);
  // effect DateTime.Utc carries epochMillis.
  if (value && typeof value === "object" && "epochMillis" in value) {
    return Number((value as { epochMillis: unknown }).epochMillis);
  }
  return Number.NaN;
}

/**
 * Positive evidence that a task run made this thread: the scheduler's prompt is its latest
 * message, or it has user-role messages and none of them was typed by a person.
 */
function hasScheduledRunEvidence(shell: AutomationShellInput, taskIds: ReadonlyArray<string>) {
  const latestId = shell.latestVisibleMessage?.id;
  if (
    latestId !== undefined &&
    taskIds.some((id) => latestId.startsWith(`${SCHEDULED_TASK_MESSAGE_PREFIX}${id}:`))
  ) {
    return true;
  }
  return shell.latestUserMessageAt != null && shell.latestUserAuthoredMessageAt === null;
}

export function classifyAutomationThread(
  shell: AutomationShellInput,
  index: AutomationTaskIndex,
  options: { readonly includeAgentLaunched: boolean },
): AutomationKind | null {
  if (shell.tags?.includes(AUTOMATION_THREAD_TAG)) return "tagged";
  if (index.boundThreadIds.has(shell.id)) return "scheduled-bound";
  const runTask = index.runTasks.get(runTitleKey(shell.projectId, shell.title));
  if (runTask !== undefined && hasScheduledRunEvidence(shell, runTask.ids)) {
    const createdAt = toMillis(shell.createdAt);
    // A small allowance: the run's thread and the task row are stamped by different writers.
    if (!Number.isFinite(createdAt) || createdAt >= runTask.createdAt - 60_000) {
      return "scheduled-run";
    }
  }
  if (shell.workflowRun != null) return "workflow";
  if (options.includeAgentLaunched && shell.createdBy === "agent" && shell.creationSource === "mcp")
    return "agent-launched";
  return null;
}

/** The sidebar key (`environmentId:threadId`) of every automation thread across environments. */
export function collectAutomationThreadKeys(
  environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly threads: ReadonlyArray<AutomationShellInput>;
    readonly index: AutomationTaskIndex;
  }>,
  options: { readonly includeAgentLaunched: boolean },
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const environment of environments) {
    for (const thread of environment.threads) {
      if (classifyAutomationThread(thread, environment.index, options) !== null) {
        keys.add(`${environment.environmentId}:${thread.id}`);
      }
    }
  }
  return keys;
}

export type AutomationAttentionInput = ThreadListRowStatusInput;

/**
 * An automation thread that wants its owner stays listed while hidden. Matches the stock row
 * status that asks for the user (approval, input, a guest's request, including subagent
 * requests), plus an unseen failure or usage limit. A ready plan may stay hidden.
 */
export function automationThreadNeedsUser(thread: AutomationAttentionInput): boolean {
  if (thread.pendingSubagentRequest != null) return true;
  const status = resolveThreadListRowStatus(thread);
  return (
    status === "approval" ||
    status === "input" ||
    status === "request" ||
    status === "failed" ||
    status === "limited"
  );
}

export interface AutomationFilterThread {
  readonly key: string;
  readonly pinnedAt: string | null;
  readonly needsUser: boolean;
}

/**
 * Keys the filter takes out of the sidebar sections, after partitioning. hide: automations
 * unless pinned, open, or waiting on the user. only (the Automations view): everything but
 * automations and the open thread.
 */
export function resolveHiddenInboxKeys<T>(
  threads: ReadonlyArray<T>,
  input: {
    readonly mode: AutomationFilterMode;
    readonly automationKeys: ReadonlySet<string>;
    readonly routeThreadKey: string | null;
    readonly describe: (thread: T) => AutomationFilterThread;
  },
): ReadonlySet<string> {
  const hidden = new Set<string>();
  if (input.mode === "show") return hidden;
  if (input.mode === "hide" && input.automationKeys.size === 0) return hidden;
  for (const thread of threads) {
    const described = input.describe(thread);
    if (described.key === input.routeThreadKey) continue;
    const isAutomation = input.automationKeys.has(described.key);
    const keep =
      input.mode === "only"
        ? isAutomation
        : !isAutomation || described.pinnedAt !== null || described.needsUser;
    if (!keep) hidden.add(described.key);
  }
  return hidden;
}

interface SidebarSections<T> {
  readonly pinnedThreads: ReadonlyArray<T>;
  readonly activeThreads: ReadonlyArray<T>;
  readonly workingThreads: ReadonlyArray<T>;
  readonly snoozedThreads: ReadonlyArray<T>;
  readonly settledThreads: ReadonlyArray<T>;
}

/**
 * Take hidden rows out of a partition's sections only: `visibleThreads` stays whole so loaded
 * older-Settled rows still count as loaded. `hiddenInboxCount` counts hidden automation rows
 * in this scoped partition.
 */
export function hideSidebarInboxRows<T, P extends SidebarSections<T>>(
  partition: P,
  hiding: {
    readonly hiddenKeys: ReadonlySet<string>;
    readonly automationKeys: ReadonlySet<string>;
  } | null,
  keyOf: (thread: T) => string,
): P & { readonly hiddenInboxCount: number } {
  if (hiding === null || hiding.hiddenKeys.size === 0) return { ...partition, hiddenInboxCount: 0 };
  const counted = new Set<string>();
  const keep = (list: ReadonlyArray<T>) => {
    const kept = list.filter((thread) => {
      const key = keyOf(thread);
      if (!hiding.hiddenKeys.has(key)) return true;
      if (hiding.automationKeys.has(key)) counted.add(key);
      return false;
    });
    return kept.length === list.length ? list : kept;
  };
  // Sections keep their array type; only rows are removed.
  return {
    ...partition,
    pinnedThreads: keep(partition.pinnedThreads),
    activeThreads: keep(partition.activeThreads),
    workingThreads: keep(partition.workingThreads),
    snoozedThreads: keep(partition.snoozedThreads),
    settledThreads: keep(partition.settledThreads),
    hiddenInboxCount: counted.size,
  } as P & { readonly hiddenInboxCount: number };
}
