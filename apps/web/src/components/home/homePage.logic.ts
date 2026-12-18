// Home page panels derived purely from state the web client already holds: thread shells
// (subscribed for the sidebar) and each environment's live scheduled-task list.
// No server change: every field read here is in the 6042 shell and scheduled-task contracts.
import type {
  EnvironmentId,
  OrchestrationV2ThreadProjection,
  ProjectId,
  ScheduledTask,
  ThreadId,
  ThreadPullRequestLink,
} from "@t3tools/contracts";
import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentShellStatus } from "@t3tools/client-runtime/state/shell";
import {
  effectiveSnoozed,
  type ThreadSnoozeShell,
} from "@t3tools/client-runtime/state/thread-settled";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import * as DateTime from "effect/DateTime";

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
  Omit<ThreadSnoozeShell, "source"> & {
    /** Read for runtime requests and, since 6288, whether the latest run was quiet. */
    readonly source?: Pick<
      EnvironmentThreadShell["source"],
      "pendingRuntimeRequest" | "latestRunQuiet"
    >;
  };

/**
 * Custom (tkstang/home-hidden): Home lists only the threads the sidebar's Filters list, across
 * every Space. `filteredKeys` (`environmentId:threadId`) is what the Filters leave out; they
 * never leave out a thread waiting on the user, so its question or approval still reaches
 * Waiting for you, as it reaches the sidebar's Needs input (dec_qaklr4zcd3ht).
 */
export function listedBySidebarFilters<T extends Pick<HomeThread, "environmentId" | "id">>(
  threads: ReadonlyArray<T>,
  filteredKeys: ReadonlySet<string>,
): ReadonlyArray<T> {
  if (filteredKeys.size === 0) return threads;
  return threads.filter((thread) => !filteredKeys.has(`${thread.environmentId}:${thread.id}`));
}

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

/**
 * `status` is the sidebar row status (`resolveThreadListRowStatus`): a failed run the user has
 * opened settles to ready, while a runtime failure with no failed run to date it stays failed.
 */
function waitingReason(thread: HomeThread, status: ThreadListStatus): WaitingReason | null {
  if (status === "approval" || status === "input" || status === "request") return status;
  // From 6288 a wait on a manual step (no question card) reads "action"; it was "input" before.
  if (status === "action") return "input";
  if (status === "failed" || status === "limited") return status;
  if (status === "ready" && hasUnseenCompletion(thread)) return "finished";
  return null;
}

function pendingRequestAt(thread: HomeThread, userInput: boolean): string | null {
  const request = thread.source?.pendingRuntimeRequest;
  if (request == null || (request.kind === "user_input") !== userInput) return null;
  return DateTime.formatIso(request.createdAt);
}

function waitingSince(thread: HomeThread, reason: WaitingReason): string | null {
  if (reason === "input") {
    const askedAt = thread.pendingUserInputAt ?? pendingRequestAt(thread, true);
    if (askedAt) return askedAt;
  }
  if (reason === "approval") {
    const requestedAt = pendingRequestAt(thread, false);
    if (requestedAt) return requestedAt;
  }
  // A runtime failure without a failed run: the run on record is older than the failure.
  if (reason === "failed" && thread.latestRun?.status !== "failed") return thread.updatedAt;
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
    const reason = waitingReason(thread, resolveThreadListRowStatus(thread));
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
    readonly projectId: ProjectId;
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

interface PullRequestGroup {
  /** The link with the freshest snapshot; a link without one only until a snapshot appears. */
  link: ThreadPullRequestLink;
  threads: Array<
    OpenPullRequestItem["threads"][number] & { readonly updatedAt: string; projectId: ProjectId }
  >;
}

function pullRequestKey(link: ThreadPullRequestLink): string {
  return `${link.host}/${link.repository}#${link.number}`.toLowerCase();
}

/** Which snapshot is fresher; a link without a snapshot is never fresher than one with it. */
function isFresherLink(candidate: ThreadPullRequestLink, current: ThreadPullRequestLink): boolean {
  if (candidate.snapshot === null) return false;
  if (current.snapshot === null) return true;
  return compareIso(current.snapshot.syncedAt, candidate.snapshot.syncedAt) < 0;
}

/**
 * Every pull request linked to a live thread, deduplicated across threads and environments by
 * host, repository and number first, so the freshest read decides its state: a stale "open" in one
 * environment cannot outvote a newer "merged" in another. Dismissed stack links are left out.
 */
function groupPullRequests(threads: ReadonlyArray<HomeThread>): Map<string, PullRequestGroup> {
  const byKey = new Map<string, PullRequestGroup>();
  for (const thread of threads) {
    if (!isLive(thread)) continue;
    for (const link of thread.pullRequests ?? []) {
      if (link.source === "stack-dismissed") continue;
      const key = pullRequestKey(link);
      const entry = byKey.get(key) ?? { link, threads: [] };
      if (isFresherLink(link, entry.link)) entry.link = link;
      if (
        !entry.threads.some(
          (t) => t.environmentId === thread.environmentId && t.threadId === thread.id,
        )
      ) {
        entry.threads.push({
          environmentId: thread.environmentId,
          threadId: thread.id,
          projectId: thread.projectId,
          title: thread.title,
          updatedAt: thread.updatedAt,
        });
      }
      byKey.set(key, entry);
    }
  }
  return byKey;
}

/**
 * Open pull requests: those whose freshest known snapshot says open. A pull request no thread has
 * a snapshot for yet is unknown, not open; `countUnsyncedPullRequests` counts those.
 */
export function deriveOpenPullRequests(threads: ReadonlyArray<HomeThread>): OpenPullRequestItem[] {
  const items: OpenPullRequestItem[] = [];
  for (const [key, { link, threads: linked }] of groupPullRequests(threads)) {
    const snapshot = link.snapshot;
    if (snapshot === null || snapshot.state !== "open") continue;
    linked.sort((a, b) => compareIsoDesc(a.updatedAt, b.updatedAt));
    items.push({
      key,
      url: link.url,
      repository: link.repository,
      number: link.number,
      title: snapshot.title,
      isDraft: snapshot.isDraft,
      attention: pullRequestAttention(link),
      checks: snapshot.checksState ?? null,
      threads: linked.map(({ environmentId, threadId, projectId, title }) => ({
        environmentId,
        threadId,
        projectId,
        title,
      })),
      updatedAt: snapshot.updatedAt,
    });
  }
  return items.sort(
    (a, b) =>
      PR_RANK[a.attention] - PR_RANK[b.attention] ||
      Number(a.isDraft) - Number(b.isDraft) ||
      compareIsoDesc(a.updatedAt, b.updatedAt),
  );
}

/** Linked pull requests no environment has synced yet, so their state is unknown. */
export function countUnsyncedPullRequests(threads: ReadonlyArray<HomeThread>): number {
  let count = 0;
  for (const { link } of groupPullRequests(threads).values()) {
    if (link.snapshot === null) count += 1;
  }
  return count;
}

/**
 * What the Open pull requests panel may claim. With unsynced links it cannot say there are none,
 * so the unknown state becomes the empty message; the footer only qualifies a non-empty list.
 */
export function openPullRequestsSummary(input: {
  readonly openCount: number;
  readonly unsyncedCount: number;
}): { readonly empty: "none" | "unconfirmed"; readonly footer: boolean } {
  return {
    empty: input.unsyncedCount > 0 ? "unconfirmed" : "none",
    footer: input.openCount > 0 && input.unsyncedCount > 0,
  };
}

/**
 * What the badge says about a task's latest run. Scheduled-task status is dispatch status: the
 * server marks a run succeeded once it started the thread or sent the message, whatever the
 * agent then did. A policy block is its own state, never folded into a run result.
 */
export type AutomationRunBadge = "blocked" | "failed" | "running" | "dispatched";

export function automationRunBadge(
  task: Pick<ScheduledTask, "lastRunStatus" | "blockedByPolicy">,
): AutomationRunBadge | null {
  if (task.blockedByPolicy !== undefined) return "blocked";
  if (task.lastRunStatus === "failed") return "failed";
  if (task.lastRunStatus === "running") return "running";
  if (task.lastRunStatus === "succeeded") return "dispatched";
  return null;
}

export interface AutomationRunItem {
  readonly environmentId: EnvironmentId;
  readonly taskId: ScheduledTask["id"];
  readonly title: string;
  readonly enabled: boolean;
  readonly status: ScheduledTask["lastRunStatus"];
  readonly badge: AutomationRunBadge;
  /** Why it cannot run (policy), kept apart from the last run's dispatch error. */
  readonly blockedReason: string | null;
  readonly lastRunAt: string | null;
  readonly nextRunAt: string | null;
  readonly error: string | null;
  readonly threadId: ThreadId | null;
  /** A failed last run, a block by policy, or a run still going: worth a look. */
  readonly needsLook: boolean;
}

/**
 * The latest run of each current scheduled task across environments (the server keeps no run
 * history), newest first, limited to `limit`. Tasks that never ran are left out unless blocked.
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
      const badge = automationRunBadge(task);
      if (badge === null) continue;
      items.push({
        environmentId,
        taskId: task.id,
        title: task.title,
        enabled: task.enabled,
        status: task.lastRunStatus,
        badge,
        blockedReason: task.blockedByPolicy ?? null,
        lastRunAt: task.lastRunAt,
        nextRunAt: task.nextRunAt,
        error: task.lastRunError,
        threadId: task.threadId,
        needsLook: badge !== "dispatched",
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

/**
 * How much of one environment's data a panel can trust. `stale` is cached data that is not live
 * (offline, or a resync in flight); `unavailable` is a disconnected environment or a failed read.
 */
export type FeedState = "loading" | "unavailable" | "stale" | "ready";

const CONNECTING_PHASES: ReadonlySet<EnvironmentConnectionPhase> = new Set([
  "available",
  "connecting",
  "reconnecting",
  "connected",
]);

export function shellFeedState(input: {
  readonly phase: EnvironmentConnectionPhase;
  readonly shellStatus: EnvironmentShellStatus;
  readonly hasSnapshot: boolean;
}): FeedState {
  if (input.shellStatus === "live") return "ready";
  if (input.hasSnapshot) return "stale";
  return CONNECTING_PHASES.has(input.phase) ? "loading" : "unavailable";
}

export function taskFeedState(input: {
  readonly phase: EnvironmentConnectionPhase;
  /** The live task subscription's result, or null while the environment is not connected. */
  readonly result: "initial" | "success" | "failure" | null;
}): FeedState {
  if (input.result === "success") return "ready";
  if (input.result === "failure") return "unavailable";
  return CONNECTING_PHASES.has(input.phase) ? "loading" : "unavailable";
}

export type FeedCoverage =
  | { readonly kind: "complete" }
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "partial";
      readonly loading: ReadonlyArray<string>;
      readonly stale: ReadonlyArray<string>;
      readonly unavailable: ReadonlyArray<string>;
    };

/**
 * Whether an empty panel may say "nothing here". Only `complete` may: a cold start is `loading`,
 * and an environment with nothing loaded (or no environment at all) is `unavailable`.
 */
export function summarizeFeedCoverage(
  feeds: ReadonlyArray<{ readonly label: string; readonly state: FeedState }>,
): FeedCoverage {
  const by = (state: FeedState) => feeds.filter((feed) => feed.state === state).map((f) => f.label);
  const loading = by("loading");
  const stale = by("stale");
  const unavailable = by("unavailable");
  const withData = feeds.length - loading.length - unavailable.length;
  if (feeds.length > 0 && loading.length === 0 && stale.length === 0 && unavailable.length === 0) {
    return { kind: "complete" };
  }
  if (withData === 0) return loading.length > 0 ? { kind: "loading" } : { kind: "unavailable" };
  return { kind: "partial", loading, stale, unavailable };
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

// A scheduled task's "succeeded" means dispatch. Only a completed answer from that task's
// own run may replace the last report. Ignore commentary and unrelated turns in the thread.
export function latestBriefing(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "messages">,
  tasks: ReadonlyArray<Pick<ScheduledTask, "id">>,
) {
  const ids = new Set(tasks.map((task) => task.id));
  const prompts = new Set(
    projection.messages
      .filter((m) => m.role === "user" && m.scheduledTaskId && ids.has(m.scheduledTaskId))
      .map((m) => m.id),
  );
  // A continuation has its own synthetic prompt. Follow only chains rooted in this schedule.
  const owned = new Set<OrchestrationV2ThreadProjection["runs"][number]["id"]>();
  const runs = projection.runs
    .toSorted((a, b) => a.ordinal - b.ordinal)
    .filter((run) => {
      const parent =
        run.restartContinuationOfRunId ??
        run.manualContinuationOfRunId ??
        run.usageLimitContinuationOfRunId;
      if (!prompts.has(run.userMessageId) && !(parent && owned.has(parent))) return false;
      owned.add(run.id);
      return true;
    })
    .reverse();
  const held = runs.some((run) => run.queueHeld && run.status === "queued");
  const working = runs.some((run) => run.completedAt === null && !run.queueHeld);
  const last = runs.find((run) => run.completedAt !== null);
  for (const run of runs) {
    if (run.status !== "completed" || !run.completedAt) continue;
    const message = projection.messages.findLast(
      (m) => m.role === "assistant" && m.runId === run.id && !m.streaming,
    );
    const body = message?.text
      .trim()
      .match(/^HOME BRIEFING[ \t]*\r?\n([\s\S]+)/)?.[1]
      ?.trim();
    if (!body) continue;
    return {
      working,
      held,
      failed: run !== last,
      answer: {
        at: DateTime.formatIso(run.completedAt),
        lines: [
          ...new Set(
            body
              .split(/\r?\n/)
              .map((line) => line.trim())
              .filter(Boolean),
          ),
        ],
      },
    };
  }
  return { working, held, failed: !!last, answer: null };
}
