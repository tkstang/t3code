/**
 * Custom (not upstream). Hide only on positive evidence: an `automation` tag, a recurring task
 * bound to a thread whose runs each start a fresh session, or a per-run thread that matches an unbound task on project, title and
 * creator, made between the task's creation and last run, with no message a person typed.
 */
import {
  resolveThreadListRowStatus,
  type ThreadListRowStatusInput,
} from "@t3tools/client-runtime/state/thread-status";
import {
  scheduledTaskThreadMode,
  type EnvironmentId,
  type OrchestrationV2ThreadShell,
  type ProjectId,
  type ScheduledTask,
  type ThreadId,
} from "@t3tools/contracts";

import type { HiddenClassification, HiddenFilterSubject } from "./sidebarSpaces.logic";

const AUTOMATION_THREAD_TAG = "automation";
/** The run's thread and the task row are stamped by different writers. */
const TASK_CREATED_ALLOWANCE_MS = 60_000;
/**
 * A run marks `lastRunAt` before it launches the thread; resolving a worktree can delay the
 * launch. A thread made later than this after the last run is not one of its runs.
 */
const RUN_LAUNCH_ALLOWANCE_MS = 10 * 60_000;

export type AutomationKind = "tagged" | "scheduled-bound" | "scheduled-run" | "workflow";

export type AutomationTaskInput = Pick<
  ScheduledTask,
  | "id"
  | "title"
  | "projectId"
  | "threadId"
  | "threadMode"
  | "createdAt"
  | "schedule"
  | "createdBy"
  | "creationSource"
  | "lastRunAt"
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
};

/** An unbound task whose runs each start a thread with the task's title and creator. */
interface RunTaskCandidate {
  readonly createdBy: AutomationTaskInput["createdBy"];
  readonly creationSource: AutomationTaskInput["creationSource"];
  /** Earliest time a run thread can carry. */
  readonly earliestAt: number;
  /** Latest time a run thread can carry: the last run's start plus the launch allowance. */
  readonly latestAt: number;
}

export interface AutomationTaskIndex {
  /** Threads a recurring task is bound to. */
  readonly boundThreadIds: ReadonlySet<ThreadId>;
  /** Unbound tasks that have run, by `${projectId}\n${title}`. */
  readonly runTasks: ReadonlyMap<string, ReadonlyArray<RunTaskCandidate>>;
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
  const runTasks = new Map<string, RunTaskCandidate[]>();
  for (const task of tasks) {
    if (task.threadId !== null) {
      // A recurring task that continues the conversation is a check-in loop (kim-loop, a PR
      // babysitter), not an automation; only fresh-session runs count (dec, Thomas 2026-12-13).
      if (task.schedule.type !== "once" && scheduledTaskThreadMode(task) === "fresh_session")
        boundThreadIds.add(task.threadId);
      continue;
    }
    const createdAt = Date.parse(task.createdAt);
    const lastRunAt = task.lastRunAt === null ? Number.NaN : Date.parse(task.lastRunAt);
    // A task that never ran, or whose times do not parse, has no run threads to claim.
    if (!Number.isFinite(createdAt) || !Number.isFinite(lastRunAt)) continue;
    const key = runTitleKey(task.projectId, task.title);
    const candidate: RunTaskCandidate = {
      createdBy: task.createdBy,
      creationSource: task.creationSource,
      earliestAt: createdAt - TASK_CREATED_ALLOWANCE_MS,
      latestAt: lastRunAt + RUN_LAUNCH_ALLOWANCE_MS,
    };
    const previous = runTasks.get(key);
    if (previous === undefined) runTasks.set(key, [candidate]);
    else previous.push(candidate);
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
 * Positive evidence that a run of one of these tasks made this thread: it has user-role
 * messages and none was typed by a person, it has the task's creator, and it was made between
 * the task's creation and its last run. Shell rows carry no message ids, so the scheduler's
 * message id cannot be checked here. Anything less leaves the row listed.
 */
function isScheduledRun(shell: AutomationShellInput, candidates: ReadonlyArray<RunTaskCandidate>) {
  if (shell.latestUserMessageAt == null || shell.latestUserAuthoredMessageAt !== null) return false;
  const createdAt = toMillis(shell.createdAt);
  if (!Number.isFinite(createdAt)) return false;
  return candidates.some(
    (candidate) =>
      shell.createdBy === candidate.createdBy &&
      shell.creationSource === candidate.creationSource &&
      createdAt >= candidate.earliestAt &&
      createdAt <= candidate.latestAt,
  );
}

export function classifyAutomationThread(
  shell: AutomationShellInput,
  index: AutomationTaskIndex,
): AutomationKind | null {
  if (shell.tags?.includes(AUTOMATION_THREAD_TAG)) return "tagged";
  if (index.boundThreadIds.has(shell.id)) return "scheduled-bound";
  const candidates = index.runTasks.get(runTitleKey(shell.projectId, shell.title));
  if (candidates !== undefined && isScheduledRun(shell, candidates)) return "scheduled-run";
  if (shell.workflowRun != null) return "workflow";
  return null;
}

/** The sidebar key (`environmentId:threadId`) of every automation thread across environments. */
export function collectAutomationThreadKeys(
  environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly threads: ReadonlyArray<AutomationShellInput>;
    readonly index: AutomationTaskIndex;
  }>,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const environment of environments) {
    for (const thread of environment.threads) {
      if (classifyAutomationThread(thread, environment.index) !== null) {
        keys.add(`${environment.environmentId}:${thread.id}`);
      }
    }
  }
  return keys;
}

export type AutomationAttentionInput = ThreadListRowStatusInput;

/**
 * An automation thread that wants its owner stays listed while hidden. Matches the stock row
 * status that asks for the user (approval, input, a manual step, a guest's request, including
 * subagent requests), plus an unseen failure or usage limit. A ready plan may stay hidden.
 */
export function automationThreadNeedsUser(thread: AutomationAttentionInput): boolean {
  if (thread.pendingSubagentRequest != null) return true;
  const status = resolveThreadListRowStatus(thread);
  return (
    status === "approval" ||
    status === "input" ||
    status === "action" ||
    status === "request" ||
    status === "failed" ||
    status === "limited"
  );
}

export interface SidebarFilterThread {
  readonly key: string;
  readonly pinnedAt: string | null;
  readonly needsUser: boolean;
  readonly automation: boolean;
  readonly hiddenProject: boolean;
  readonly hiddenThread: boolean;
}

export interface SidebarFilterOptions {
  /** The Automations Space: automations only, whatever the rules and toggles say. */
  readonly automationsOnly: boolean;
  readonly showHiddenProjects: boolean;
  readonly showHiddenThreads: boolean;
  readonly showAutomations: boolean;
}

/**
 * Whether the sidebar's filters take a row out. A row waiting on the user always stays; a
 * pinned automation stays as before. Hidden rules and explicit hides apply to everything else.
 */
function isFilteredOut(thread: SidebarFilterThread, options: SidebarFilterOptions): boolean {
  if (options.automationsOnly) return !thread.automation;
  if (thread.needsUser) return false;
  return (
    (thread.hiddenProject && !options.showHiddenProjects) ||
    (thread.hiddenThread && !options.showHiddenThreads) ||
    (thread.automation && !options.showAutomations && thread.pinnedAt === null)
  );
}

/**
 * A hidden row that lists anyway, through a Filters toggle or as the open thread, is dimmed and
 * marked. One shown because it waits on the user, or in the Automations Space, is not.
 */
export function dimsWhenListed(
  thread: SidebarFilterThread,
  options: SidebarFilterOptions,
): boolean {
  return (
    !options.automationsOnly && !thread.needsUser && (thread.hiddenProject || thread.hiddenThread)
  );
}

/** Keys the filters take out of the sidebar sections, after partitioning. The open thread stays. */
export function resolveHiddenInboxKeys<T>(
  threads: ReadonlyArray<T>,
  input: {
    readonly options: SidebarFilterOptions;
    readonly routeThreadKey: string | null;
    readonly describe: (thread: T) => SidebarFilterThread;
  },
): ReadonlySet<string> {
  const hidden = new Set<string>();
  for (const thread of threads) {
    const described = input.describe(thread);
    if (described.key === input.routeThreadKey) continue;
    if (isFilteredOut(described, input.options)) hidden.add(described.key);
  }
  return hidden;
}

/** A thread as the sidebar's filters see it. */
export type SidebarFilterShell = AutomationAttentionInput & {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly pinnedAt: string | null;
  readonly archivedAt: unknown;
};

export interface SidebarFilterRow extends SidebarFilterThread {
  readonly archived: boolean;
  /** `${environmentId}:${projectId}`. */
  readonly projectKey: string;
}

/**
 * Describe each thread for the filters: what the hidden rules and explicit hides say, whether it
 * is an automation (a rule or the scheduled-task evidence in `automationKeys`), and whether it
 * waits on the user.
 */
export function describeSidebarFilterRows<T extends SidebarFilterShell>(
  threads: ReadonlyArray<T>,
  input: {
    readonly classify: (subject: HiddenFilterSubject) => HiddenClassification;
    readonly automationKeys: ReadonlySet<string>;
    /** The names the sidebar shows the thread's project under, which project rules test. */
    readonly projectNamesOf: (thread: T) => ReadonlyArray<string>;
  },
): SidebarFilterRow[] {
  return threads.map((thread) => {
    const key = `${thread.environmentId}:${thread.id}`;
    const projectKey = `${thread.environmentId}:${thread.projectId}`;
    const classified = input.classify({
      key,
      projectKey,
      projectNames: input.projectNamesOf(thread),
      title: thread.title,
    });
    return {
      ...classified,
      key,
      pinnedAt: thread.pinnedAt,
      needsUser: automationThreadNeedsUser(thread),
      automation: classified.automation || input.automationKeys.has(key),
      archived: thread.archivedAt !== null,
      projectKey,
    };
  });
}

export type SidebarFilterToggles = Pick<
  SidebarFilterOptions,
  "showHiddenProjects" | "showHiddenThreads" | "showAutomations"
>;

/**
 * What the Filters leave out of every Space, as if no thread were open and the Automations Space
 * were not held: the status strip, the Space badges and Home (tkstang/home-hidden) read it.
 */
export function resolveSpacelessFilteredKeys(
  rows: ReadonlyArray<SidebarFilterThread>,
  toggles: SidebarFilterToggles,
): ReadonlySet<string> {
  return resolveHiddenInboxKeys(rows, {
    options: { ...toggles, automationsOnly: false },
    routeThreadKey: null,
    describe: (row) => row,
  });
}

interface SidebarSections<T> {
  readonly pinnedThreads: ReadonlyArray<T>;
  readonly activeThreads: ReadonlyArray<T>;
  readonly workingThreads: ReadonlyArray<T>;
  readonly snoozedThreads: ReadonlyArray<T>;
  readonly settledThreads: ReadonlyArray<T>;
  /** A fork section above Pinned (tkstang/needs-input-6042), when that branch is merged. */
  readonly needsInputThreads?: ReadonlyArray<T>;
  /** Every listable row search reads; hidden rows leave it too, as they leave the sections. */
  readonly searchableThreads?: ReadonlyArray<T>;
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
    // Hide mode never hides a Needs Input row, but "only automations" and Space scope must.
    ...(partition.needsInputThreads === undefined
      ? {}
      : { needsInputThreads: keep(partition.needsInputThreads) }),
    ...(partition.searchableThreads === undefined
      ? {}
      : {
          searchableThreads: partition.searchableThreads.filter(
            (thread) => !hiding.hiddenKeys.has(keyOf(thread)),
          ),
        }),
    hiddenInboxCount: counted.size,
  } as P & { readonly hiddenInboxCount: number };
}
