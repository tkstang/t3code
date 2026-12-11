/**
 * Custom (not upstream). Shells carry no automation marker: task runs inherit the task's
 * createdBy/creationSource. Bound tasks name their thread; per-run threads match the task's
 * project and locked title; agent-launched (agent + mcp) threads count only when opted in.
 */
import type {
  EnvironmentId,
  OrchestrationV2ThreadShell,
  ProjectId,
  ScheduledTask,
  ThreadId,
} from "@t3tools/contracts";

import type { AutomationFilterMode } from "./sidebarSpaces.logic";

const AUTOMATION_THREAD_TAG = "automation";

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
};

export interface AutomationTaskIndex {
  /** Threads a recurring task is bound to. */
  readonly boundThreadIds: ReadonlySet<ThreadId>;
  /** New-thread tasks by `${projectId}\n${title}`, with their earliest creation time. */
  readonly runTitleCreatedAt: ReadonlyMap<string, number>;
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
  const runTitleCreatedAt = new Map<string, number>();
  for (const task of tasks) {
    if (task.threadId !== null) {
      if (task.schedule.type !== "once") boundThreadIds.add(task.threadId);
      continue;
    }
    const key = runTitleKey(task.projectId, task.title);
    const createdAt = Date.parse(task.createdAt);
    const previous = runTitleCreatedAt.get(key);
    if (Number.isFinite(createdAt) && (previous === undefined || createdAt < previous)) {
      runTitleCreatedAt.set(key, createdAt);
    }
  }
  return { boundThreadIds, runTitleCreatedAt };
}

export const EMPTY_AUTOMATION_TASK_INDEX: AutomationTaskIndex = {
  boundThreadIds: new Set(),
  runTitleCreatedAt: new Map(),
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

export function classifyAutomationThread(
  shell: AutomationShellInput,
  index: AutomationTaskIndex,
  options: { readonly includeAgentLaunched: boolean },
): AutomationKind | null {
  if (shell.tags?.includes(AUTOMATION_THREAD_TAG)) return "tagged";
  if (index.boundThreadIds.has(shell.id)) return "scheduled-bound";
  const taskCreatedAt = index.runTitleCreatedAt.get(runTitleKey(shell.projectId, shell.title));
  if (taskCreatedAt !== undefined) {
    const createdAt = toMillis(shell.createdAt);
    // A small allowance: the run's thread and the task row are stamped by different writers.
    if (!Number.isFinite(createdAt) || createdAt >= taskCreatedAt - 60_000) return "scheduled-run";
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

export interface AutomationFilterThread {
  readonly key: string;
  readonly pinnedAt: string | null;
  readonly hasPendingApprovals: boolean;
  readonly hasPendingUserInput: boolean;
  readonly hasActionableProposedPlan: boolean;
  readonly pendingSubagentRequest?: unknown;
}

/** An automation thread that wants the user stays in the inbox while hidden. */
function automationThreadNeedsUser(thread: AutomationFilterThread): boolean {
  return (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.hasActionableProposedPlan ||
    thread.pendingSubagentRequest != null
  );
}

/**
 * Apply the automation filter to the sidebar's listed threads.
 * - show: unchanged.
 * - hide: drop automation threads unless pinned, open, or waiting on the user.
 * - only: the Automations view: automation threads, plus the open thread.
 */
export function filterAutomationThreads<T>(
  threads: ReadonlyArray<T>,
  input: {
    readonly mode: AutomationFilterMode;
    readonly automationKeys: ReadonlySet<string>;
    readonly routeThreadKey: string | null;
    readonly describe: (thread: T) => AutomationFilterThread;
  },
): ReadonlyArray<T> {
  if (input.mode === "show") return threads;
  if (input.mode === "hide" && input.automationKeys.size === 0) return threads;
  const kept = threads.filter((thread) => {
    const described = input.describe(thread);
    if (described.key === input.routeThreadKey) return true;
    const isAutomation = input.automationKeys.has(described.key);
    if (input.mode === "only") return isAutomation;
    return !isAutomation || described.pinnedAt !== null || automationThreadNeedsUser(described);
  });
  return kept.length === threads.length ? threads : kept;
}
