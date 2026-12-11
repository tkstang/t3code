// Home page panels derived purely from state the web client already holds: thread shells
// (subscribed for the sidebar) and each environment's live scheduled-task list.
// No server change: every field read here is in the 6042 shell and scheduled-task contracts.
import type {
  EnvironmentId,
  ProjectId,
  ScheduledTask,
  ThreadId,
  ThreadPullRequestLink,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  effectiveSnoozed,
  hasUnseenRunFailure,
  type ThreadSnoozeShell,
} from "@t3tools/client-runtime/state/thread-settled";
import {
  hasUnseenCompletion,
  resolveThreadListStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";

export type HomeThread = Pick<
  EnvironmentThreadShell,
  | "environmentId"
  | "id"
  | "projectId"
  | "title"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingUserInputAt"
  | "pendingSubagentRequest"
  | "pendingGuestMessageCount"
  | "runtime"
  | "blockedOnThreadWait"
  | "connectionPhase"
  | "remoteWorking"
  | "pendingBackgroundTasks"
  | "latestRun"
  | "lastVisitedAt"
  | "archivedAt"
  | "deletedAt"
  | "settledOverride"
  | "snoozedUntil"
  | "updatedAt"
  | "pullRequests"
> &
  ThreadSnoozeShell;

/** Why a thread is on the "Waiting for you" panel, most urgent first. */
export type WaitingReason = "approval" | "input" | "request" | "failed" | "limited" | "finished";

const WAITING_RANK: Record<WaitingReason, number> = {
  approval: 0,
  input: 0,
  request: 1,
  failed: 2,
  limited: 3,
  finished: 4,
};

export interface WaitingItem {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly reason: WaitingReason;
  /** When the wait started, best effort: the pending request, else the latest run's end. */
  readonly since: string | null;
}

function isLive(thread: HomeThread): boolean {
  return thread.archivedAt == null && thread.deletedAt == null;
}

function waitingReason(thread: HomeThread, status: ThreadListStatus): WaitingReason | null {
  if (status === "approval" || status === "input" || status === "request") return status;
  if (status === "failed" && hasUnseenRunFailure(thread)) return "failed";
  if (status === "limited") return "limited";
  if (status === "ready" && hasUnseenCompletion(thread)) return "finished";
  return null;
}

function waitingSince(thread: HomeThread, reason: WaitingReason): string | null {
  if (reason === "input" && thread.pendingUserInputAt) return thread.pendingUserInputAt;
  return thread.latestRun?.completedAt ?? thread.latestRun?.startedAt ?? thread.updatedAt;
}

/**
 * Threads that need a person. Snooze follows T3's own rule (`effectiveSnoozed`): a snoozed
 * question stays hidden until a new request or failure raises a hand. Settle hides only unread
 * results and failures; a question or approval on a settled thread still shows.
 */
export function deriveWaitingForYou(
  threads: ReadonlyArray<HomeThread>,
  options: { readonly now: string; readonly includeFinished?: boolean },
): WaitingItem[] {
  const items: WaitingItem[] = [];
  for (const thread of threads) {
    if (!isLive(thread)) continue;
    const reason = waitingReason(thread, resolveThreadListStatus(thread));
    if (reason === null) continue;
    if (reason === "finished" && options.includeFinished === false) continue;
    if (effectiveSnoozed(thread, { now: options.now })) continue;
    const blocking = reason === "approval" || reason === "input" || reason === "request";
    if (!blocking && thread.settledOverride === "settled") continue;
    items.push({
      environmentId: thread.environmentId,
      threadId: thread.id,
      projectId: thread.projectId,
      title: thread.title,
      reason,
      since: waitingSince(thread, reason),
    });
  }
  return items.sort(
    (a, b) =>
      WAITING_RANK[a.reason] - WAITING_RANK[b.reason] ||
      // Oldest wait first inside a group: it has waited longest.
      compareIso(a.since, b.since),
  );
}

/** What about an open pull request needs the user, most urgent first. */
export type PullRequestAttention =
  | "failing"
  | "changes-requested"
  | "conflicting"
  | "rebase"
  | "pending"
  | "review-required"
  | "ready"
  | "approved"
  | "unknown";

const PR_RANK: Record<PullRequestAttention, number> = {
  failing: 0,
  "changes-requested": 1,
  conflicting: 2,
  rebase: 3,
  approved: 4,
  ready: 5,
  pending: 6,
  "review-required": 7,
  unknown: 8,
};

export interface OpenPullRequestItem {
  readonly key: string;
  readonly url: string;
  readonly repository: string;
  readonly number: number;
  readonly title: string;
  readonly isDraft: boolean;
  readonly attention: PullRequestAttention;
  readonly checks: "passing" | "failing" | "pending" | null;
  /** Every live thread that links this pull request; the first is the most recently updated. */
  readonly threads: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly title: string;
  }>;
  readonly updatedAt: string | null;
}

export function pullRequestAttention(link: ThreadPullRequestLink): PullRequestAttention {
  const snapshot = link.snapshot;
  if (snapshot === null) return "unknown";
  if (snapshot.checksState === "failing") return "failing";
  if (snapshot.reviewDecision === "changes-requested") return "changes-requested";
  if (snapshot.mergeability === "conflicting") return "conflicting";
  if (snapshot.rebaseRequired === true) return "rebase";
  if (snapshot.checksState === "pending") return "pending";
  if (snapshot.reviewDecision === "approved") return "approved";
  if (snapshot.reviewDecision === "review-required") return "review-required";
  if (snapshot.checksState === "passing") return "ready";
  return "unknown";
}

/**
 * Open pull requests linked to live threads, deduplicated across threads and environments by
 * host, repository and number. Closed, merged and dismissed stack links are left out.
 */
export function deriveOpenPullRequests(threads: ReadonlyArray<HomeThread>): OpenPullRequestItem[] {
  const byKey = new Map<
    string,
    {
      link: ThreadPullRequestLink;
      threads: Array<OpenPullRequestItem["threads"][number] & { updatedAt: string }>;
    }
  >();
  for (const thread of threads) {
    if (!isLive(thread)) continue;
    for (const link of thread.pullRequests ?? []) {
      if (link.source === "stack-dismissed") continue;
      if (link.snapshot !== null && link.snapshot.state !== "open") continue;
      const key = `${link.host}/${link.repository}#${link.number}`.toLowerCase();
      const entry = byKey.get(key) ?? { link, threads: [] };
      // Keep the freshest snapshot when two threads carry different reads of one pull request.
      if (
        link.snapshot !== null &&
        (entry.link.snapshot === null ||
          compareIso(entry.link.snapshot.syncedAt, link.snapshot.syncedAt) < 0)
      ) {
        entry.link = link;
      }
      if (
        !entry.threads.some(
          (t) => t.environmentId === thread.environmentId && t.threadId === thread.id,
        )
      ) {
        entry.threads.push({
          environmentId: thread.environmentId,
          threadId: thread.id,
          title: thread.title,
          updatedAt: thread.updatedAt,
        });
      }
      byKey.set(key, entry);
    }
  }
  const items: OpenPullRequestItem[] = [];
  for (const [key, { link, threads: linked }] of byKey) {
    linked.sort((a, b) => compareIsoDesc(a.updatedAt, b.updatedAt));
    items.push({
      key,
      url: link.url,
      repository: link.repository,
      number: link.number,
      title: link.snapshot?.title ?? `${link.repository}#${link.number}`,
      isDraft: link.snapshot?.isDraft ?? false,
      attention: pullRequestAttention(link),
      checks: link.snapshot?.checksState ?? null,
      threads: linked.map(({ environmentId, threadId, title }) => ({
        environmentId,
        threadId,
        title,
      })),
      updatedAt: link.snapshot?.updatedAt ?? null,
    });
  }
  return items.sort(
    (a, b) =>
      PR_RANK[a.attention] - PR_RANK[b.attention] ||
      Number(a.isDraft) - Number(b.isDraft) ||
      compareIsoDesc(a.updatedAt, b.updatedAt),
  );
}

export interface AutomationRunItem {
  readonly environmentId: EnvironmentId;
  readonly taskId: ScheduledTask["id"];
  readonly title: string;
  readonly enabled: boolean;
  readonly status: ScheduledTask["lastRunStatus"];
  readonly lastRunAt: string | null;
  readonly nextRunAt: string | null;
  readonly error: string | null;
  readonly threadId: ThreadId | null;
  /** A failed last run, a block by policy, or a run still going: worth a look. */
  readonly needsLook: boolean;
}

/**
 * Scheduled tasks across environments that have run, newest run first, limited to `limit`.
 * Failed, blocked and running tasks come first so a quiet success never hides a broken job.
 */
export function deriveRecentAutomationRuns(
  tasksByEnvironment: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly tasks: ReadonlyArray<ScheduledTask>;
  }>,
  options: { readonly limit: number },
): AutomationRunItem[] {
  const items: AutomationRunItem[] = [];
  for (const { environmentId, tasks } of tasksByEnvironment) {
    for (const task of tasks) {
      if (task.lastRunStatus === "never" && task.blockedByPolicy === undefined) continue;
      items.push({
        environmentId,
        taskId: task.id,
        title: task.title,
        enabled: task.enabled,
        status: task.lastRunStatus,
        lastRunAt: task.lastRunAt,
        nextRunAt: task.nextRunAt,
        error: task.blockedByPolicy ?? task.lastRunError,
        threadId: task.threadId,
        needsLook:
          task.lastRunStatus === "failed" ||
          task.lastRunStatus === "running" ||
          task.blockedByPolicy !== undefined,
      });
    }
  }
  return items
    .sort(
      (a, b) =>
        Number(b.needsLook) - Number(a.needsLook) || compareIsoDesc(a.lastRunAt, b.lastRunAt),
    )
    .slice(0, options.limit);
}

/** Ascending by ISO time; nulls last. */
function compareIso(a: string | null | undefined, b: string | null | undefined): number {
  const am = a ? Date.parse(a) : Number.NaN;
  const bm = b ? Date.parse(b) : Number.NaN;
  if (Number.isNaN(am) && Number.isNaN(bm)) return 0;
  if (Number.isNaN(am)) return 1;
  if (Number.isNaN(bm)) return -1;
  return am - bm;
}

/** Descending by ISO time (newest first); nulls still last. */
function compareIsoDesc(a: string | null | undefined, b: string | null | undefined): number {
  const am = a ? Date.parse(a) : Number.NaN;
  const bm = b ? Date.parse(b) : Number.NaN;
  if (Number.isNaN(am) && Number.isNaN(bm)) return 0;
  if (Number.isNaN(am)) return 1;
  if (Number.isNaN(bm)) return -1;
  return bm - am;
}

/** Compact age such as "5m", "3h", "2d"; "now" under a minute; "" without a time. */
export function formatAgo(iso: string | null | undefined, nowMs: number): string {
  if (!iso) return "";
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "";
  const minutes = Math.floor(Math.max(0, nowMs - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}
