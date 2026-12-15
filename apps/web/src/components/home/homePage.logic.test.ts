import type {
  EnvironmentId,
  ProjectId,
  ScheduledTask,
  ThreadId,
  ThreadPullRequestLink,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  describeSidebarFilterRows,
  resolveSpacelessFilteredKeys,
  type SidebarFilterToggles,
} from "../sidebar/spaces/automationThreads.logic";
import { compileHiddenFilters } from "../sidebar/spaces/sidebarSpaces.logic";

import {
  automationRunBadge,
  countUnsyncedPullRequests,
  deriveOpenPullRequests,
  deriveRecentAutomationRuns,
  deriveWaitingForYou,
  formatAgo,
  latestBriefing,
  listedBySidebarFilters,
  openPullRequestsSummary,
  pullRequestAttention,
  shellFeedState,
  summarizeFeedCoverage,
  taskFeedState,
  type HomeThread,
} from "./homePage.logic";

const NOW = "2026-12-10T12:00:00.000Z";
const env = (id: string) => id as EnvironmentId;

function thread(
  id: string,
  overrides: Partial<Record<keyof HomeThread, unknown>> = {},
): HomeThread {
  return {
    environmentId: env("env-a"),
    id: id as ThreadId,
    projectId: "project-1" as ProjectId,
    title: `Thread ${id}`,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingUserInputAt: null,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    runtime: null,
    blockedOnThreadWait: false,
    remoteWorking: false,
    pendingBackgroundTasks: [],
    latestRun: null,
    lastVisitedAt: null,
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    snoozedUntil: null,
    snoozedAt: null,
    updatedAt: "2026-12-10T09:00:00.000Z",
    pullRequests: [],
    ...overrides,
  } as HomeThread;
}

function completedRun(completedAt: string, status = "completed") {
  return {
    runId: "run-1",
    status,
    requestedAt: completedAt,
    startedAt: completedAt,
    completedAt,
    assistantMessageId: null,
  };
}

function prLink(
  number: number,
  snapshot: Partial<NonNullable<ThreadPullRequestLink["snapshot"]>> | null,
  overrides: Partial<ThreadPullRequestLink> = {},
): ThreadPullRequestLink {
  return {
    host: "github.com",
    repository: "tkstang/t3code",
    number,
    url: `https://github.com/tkstang/t3code/pull/${number}`,
    source: "created",
    linkedAt: "2026-12-09T00:00:00.000Z",
    stack: null,
    snapshot:
      snapshot === null
        ? null
        : ({
            state: "open",
            title: `PR ${number}`,
            headBranch: "feature",
            baseBranch: "main",
            isDraft: false,
            updatedAt: "2026-12-10T08:00:00.000Z",
            syncedAt: "2026-12-10T08:00:00.000Z",
            ...snapshot,
          } as ThreadPullRequestLink["snapshot"]),
    ...overrides,
  } as ThreadPullRequestLink;
}

describe("deriveWaitingForYou", () => {
  it("lists questions and approvals before failures and unread results, oldest wait first", () => {
    const items = deriveWaitingForYou(
      [
        thread("done", {
          latestRun: completedRun("2026-12-10T10:00:00.000Z"),
          lastVisitedAt: "2026-12-10T09:30:00.000Z",
        }),
        thread("q-new", {
          hasPendingUserInput: true,
          pendingUserInputAt: "2026-12-10T11:00:00.000Z",
        }),
        thread("q-old", {
          hasPendingUserInput: true,
          pendingUserInputAt: "2026-12-10T08:00:00.000Z",
        }),
        thread("failed", {
          runtime: { status: "failed", activeRunId: null, updatedAt: NOW },
          latestRun: completedRun("2026-12-10T10:30:00.000Z", "failed"),
        }),
      ],
      { now: NOW },
    );
    expect(items.map((item) => [item.threadId, item.reason])).toEqual([
      ["q-old", "input"],
      ["q-new", "input"],
      ["failed", "failed"],
      ["done", "finished"],
    ]);
    expect(items[0]?.since).toBe("2026-12-10T08:00:00.000Z");
  });

  it("lists a thread waiting on a manual step as input, settled or not", () => {
    const waiting = {
      hasPendingUserInput: true,
      pendingUserInputAt: "2026-12-10T09:00:00.000Z",
      pendingBackgroundTasks: [{ needsUserAction: true }],
    };
    const items = deriveWaitingForYou(
      [thread("step", waiting), thread("step-settled", { ...waiting, settledOverride: "settled" })],
      { now: NOW },
    );
    expect(items.map((item) => [item.threadId, item.reason])).toEqual([
      ["step", "input"],
      ["step-settled", "input"],
    ]);
  });

  it("leaves out idle, read, archived and settled-but-not-blocking threads", () => {
    const items = deriveWaitingForYou(
      [
        thread("idle"),
        thread("read", {
          latestRun: completedRun("2026-12-10T10:00:00.000Z"),
          lastVisitedAt: "2026-12-10T10:30:00.000Z",
        }),
        thread("archived", { hasPendingApprovals: true, archivedAt: NOW }),
        thread("settled-done", {
          settledOverride: "settled",
          latestRun: completedRun("2026-12-10T10:00:00.000Z"),
          lastVisitedAt: "2026-12-10T09:00:00.000Z",
        }),
        thread("settled-question", { settledOverride: "settled", hasPendingApprovals: true }),
      ],
      { now: NOW },
    );
    expect(items.map((item) => item.threadId)).toEqual(["settled-question"]);
  });

  it("hides a question snoozed after it was asked, but shows a newer one", () => {
    const snoozed = {
      snoozedUntil: "2026-12-11T09:00:00.000Z",
      snoozedAt: "2026-12-10T10:00:00.000Z",
      hasPendingUserInput: true,
    };
    const items = deriveWaitingForYou(
      [
        thread("asked-before-snooze", {
          ...snoozed,
          pendingUserInputAt: "2026-12-10T09:00:00.000Z",
        }),
        thread("asked-after-snooze", {
          ...snoozed,
          pendingUserInputAt: "2026-12-10T11:00:00.000Z",
        }),
      ],
      { now: NOW },
    );
    expect(items.map((item) => item.threadId)).toEqual(["asked-after-snooze"]);
  });

  it("keeps a runtime failure that has no failed run record, like the sidebar row", () => {
    const items = deriveWaitingForYou(
      [
        thread("runtime-failed", {
          // The session failed after a run that completed and was already read.
          runtime: { status: "failed", activeRunId: null, updatedAt: NOW },
          latestRun: completedRun("2026-12-10T10:00:00.000Z"),
          lastVisitedAt: "2026-12-10T10:30:00.000Z",
          updatedAt: "2026-12-10T11:00:00.000Z",
        }),
        thread("failed-run-read", {
          runtime: { status: "failed", activeRunId: null, updatedAt: NOW },
          latestRun: completedRun("2026-12-10T10:00:00.000Z", "failed"),
          lastVisitedAt: "2026-12-10T10:30:00.000Z",
        }),
      ],
      { now: NOW },
    );
    expect(items.map((item) => [item.threadId, item.reason, item.since])).toEqual([
      ["runtime-failed", "failed", "2026-12-10T11:00:00.000Z"],
    ]);
  });

  it("orders approvals by when the pending request was made", () => {
    const pending = (createdAt: string) => ({
      source: {
        pendingRuntimeRequest: {
          id: "request-1",
          kind: "command",
          createdAt: DateTime.makeUnsafe(createdAt),
        },
      },
    });
    const items = deriveWaitingForYou(
      [
        thread("asked-late", {
          hasPendingApprovals: true,
          // An earlier run finished long before; it must not date the approval.
          latestRun: completedRun("2026-12-10T06:00:00.000Z"),
          ...pending("2026-12-10T11:30:00.000Z"),
        }),
        thread("asked-early", {
          hasPendingApprovals: true,
          latestRun: completedRun("2026-12-10T10:00:00.000Z"),
          ...pending("2026-12-10T10:05:00.000Z"),
        }),
      ],
      { now: NOW },
    );
    expect(items.map((item) => [item.threadId, item.since])).toEqual([
      ["asked-early", "2026-12-10T10:05:00.000Z"],
      ["asked-late", "2026-12-10T11:30:00.000Z"],
    ]);
  });

  it("can leave unread results out", () => {
    const items = deriveWaitingForYou(
      [
        thread("done", {
          latestRun: completedRun("2026-12-10T10:00:00.000Z"),
          lastVisitedAt: "2026-12-10T09:30:00.000Z",
        }),
      ],
      { now: NOW, includeFinished: false },
    );
    expect(items).toEqual([]);
  });
});

describe("deriveOpenPullRequests", () => {
  it("ranks failing checks and requested changes first and drops closed or dismissed links", () => {
    const items = deriveOpenPullRequests([
      thread("t1", {
        pullRequests: [
          prLink(1, { checksState: "passing", reviewDecision: "approved" }),
          prLink(2, { checksState: "failing" }),
          prLink(3, { state: "merged" }),
          prLink(4, { checksState: "pending" }, { source: "stack-dismissed" }),
        ],
      }),
      thread("t2", { pullRequests: [prLink(5, { reviewDecision: "changes-requested" })] }),
    ]);
    expect(items.map((item) => [item.number, item.attention])).toEqual([
      [2, "failing"],
      [5, "changes-requested"],
      [1, "approved"],
    ]);
  });

  it("merges one pull request linked from several threads and keeps the freshest snapshot", () => {
    const items = deriveOpenPullRequests([
      thread("older", {
        updatedAt: "2026-12-10T08:00:00.000Z",
        pullRequests: [prLink(7, { checksState: "pending", syncedAt: "2026-12-10T08:00:00.000Z" })],
      }),
      thread("newer", {
        environmentId: env("env-b"),
        updatedAt: "2026-12-10T11:00:00.000Z",
        pullRequests: [prLink(7, { checksState: "failing", syncedAt: "2026-12-10T11:00:00.000Z" })],
      }),
      thread("archived", {
        archivedAt: NOW,
        pullRequests: [prLink(7, { checksState: "passing" })],
      }),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]?.attention).toBe("failing");
    expect(items[0]?.threads.map((t) => t.threadId)).toEqual(["newer", "older"]);
  });

  it("lets the freshest snapshot decide the state across environments", () => {
    const items = deriveOpenPullRequests([
      thread("stale-open", {
        pullRequests: [prLink(8, { state: "open", syncedAt: "2026-12-10T08:00:00.000Z" })],
      }),
      thread("fresh-merged", {
        environmentId: env("env-b"),
        pullRequests: [prLink(8, { state: "merged", syncedAt: "2026-12-10T11:00:00.000Z" })],
      }),
      thread("fresh-open", {
        pullRequests: [prLink(10, { state: "open", syncedAt: "2026-12-10T11:00:00.000Z" })],
      }),
      thread("stale-closed", {
        environmentId: env("env-b"),
        pullRequests: [prLink(10, { state: "closed", syncedAt: "2026-12-10T07:00:00.000Z" })],
      }),
    ]);
    expect(items.map((item) => [item.number, item.threads.map((t) => t.threadId)])).toEqual([
      [10, ["fresh-open", "stale-closed"]],
    ]);
  });

  it("does not count unsynced links as open, and counts them separately", () => {
    const threads = [
      thread("t1", { pullRequests: [prLink(11, null), prLink(12, { state: "open" })] }),
      thread("t2", { environmentId: env("env-b"), pullRequests: [prLink(11, null)] }),
      thread("t3", { pullRequests: [prLink(13, null), prLink(13, { state: "merged" })] }),
    ];
    expect(deriveOpenPullRequests(threads).map((item) => item.number)).toEqual([12]);
    expect(countUnsyncedPullRequests(threads)).toBe(1);
  });

  it("never says there are no open pull requests while some links are unsynced", () => {
    // Only unsynced links: the unknown state is the empty message, with no footer under it.
    expect(openPullRequestsSummary({ openCount: 0, unsyncedCount: 2 })).toEqual({
      empty: "unconfirmed",
      footer: false,
    });
    expect(openPullRequestsSummary({ openCount: 0, unsyncedCount: 0 })).toEqual({
      empty: "none",
      footer: false,
    });
    // A list of confirmed ones keeps the footer that qualifies it.
    expect(openPullRequestsSummary({ openCount: 1, unsyncedCount: 2 }).footer).toBe(true);
    expect(openPullRequestsSummary({ openCount: 1, unsyncedCount: 0 }).footer).toBe(false);
  });

  it("reads a link without a snapshot as unknown", () => {
    expect(pullRequestAttention(prLink(9, null))).toBe("unknown");
    expect(pullRequestAttention(prLink(9, { mergeability: "conflicting" }))).toBe("conflicting");
    expect(pullRequestAttention(prLink(9, { rebaseRequired: true }))).toBe("rebase");
  });
});

describe("deriveRecentAutomationRuns", () => {
  function task(id: string, overrides: Partial<ScheduledTask>): ScheduledTask {
    return {
      id,
      title: `Task ${id}`,
      enabled: true,
      threadId: null,
      nextRunAt: null,
      lastRunAt: null,
      lastRunStatus: "never",
      lastRunError: null,
      ...overrides,
    } as ScheduledTask;
  }

  it("puts failed and blocked tasks first, then newest runs, skips never-run tasks, and limits", () => {
    const items = deriveRecentAutomationRuns(
      [
        {
          environmentId: env("env-a"),
          tasks: [
            task("never", {}),
            task("ok-old", { lastRunStatus: "succeeded", lastRunAt: "2026-12-09T08:00:00.000Z" }),
            task("ok-new", { lastRunStatus: "succeeded", lastRunAt: "2026-12-10T08:00:00.000Z" }),
          ],
        },
        {
          environmentId: env("env-b"),
          tasks: [
            task("broken", {
              lastRunStatus: "failed",
              lastRunAt: "2026-12-08T08:00:00.000Z",
              lastRunError: "boom",
            }),
            task("blocked", { blockedByPolicy: "Webhooks are off" }),
          ],
        },
      ],
      { limit: 3 },
    );
    expect(items.map((item) => [item.taskId, item.needsLook])).toEqual([
      ["broken", true],
      ["blocked", true],
      ["ok-new", false],
    ]);
    expect(items[0]?.error).toBe("boom");
  });

  it("shows a policy block apart from the last run's dispatch result", () => {
    const [item] = deriveRecentAutomationRuns(
      [
        {
          environmentId: env("env-a"),
          tasks: [
            task("blocked-after-success", {
              lastRunStatus: "succeeded",
              lastRunAt: "2026-12-10T08:00:00.000Z",
              blockedByPolicy: "Webhooks are off",
            }),
          ],
        },
      ],
      { limit: 3 },
    );
    expect(item).toMatchObject({
      badge: "blocked",
      blockedReason: "Webhooks are off",
      error: null,
      needsLook: true,
    });
    expect(automationRunBadge({ lastRunStatus: "succeeded" })).toBe("dispatched");
    expect(automationRunBadge({ lastRunStatus: "never" })).toBeNull();
  });
});

describe("feed coverage", () => {
  it("reads each environment's shell as loading, unavailable, stale or ready", () => {
    expect(shellFeedState({ phase: "connected", shellStatus: "live", hasSnapshot: true })).toBe(
      "ready",
    );
    expect(shellFeedState({ phase: "connected", shellStatus: "empty", hasSnapshot: false })).toBe(
      "loading",
    );
    expect(shellFeedState({ phase: "connecting", shellStatus: "empty", hasSnapshot: false })).toBe(
      "loading",
    );
    expect(shellFeedState({ phase: "error", shellStatus: "empty", hasSnapshot: false })).toBe(
      "unavailable",
    );
    expect(shellFeedState({ phase: "offline", shellStatus: "cached", hasSnapshot: true })).toBe(
      "stale",
    );
    expect(
      shellFeedState({ phase: "connected", shellStatus: "synchronizing", hasSnapshot: true }),
    ).toBe("stale");
  });

  it("reads each environment's task list as loading, unavailable or ready", () => {
    expect(taskFeedState({ phase: "connected", result: "success" })).toBe("ready");
    expect(taskFeedState({ phase: "connected", result: "initial" })).toBe("loading");
    expect(taskFeedState({ phase: "connected", result: "failure" })).toBe("unavailable");
    expect(taskFeedState({ phase: "reconnecting", result: null })).toBe("loading");
    expect(taskFeedState({ phase: "error", result: null })).toBe("unavailable");
  });

  it("never reads missing data as all clear", () => {
    const feed = (label: string, state: "loading" | "unavailable" | "stale" | "ready") => ({
      label,
      state,
    });
    // Cold start: nothing has loaded yet.
    expect(summarizeFeedCoverage([feed("Mac", "loading")]).kind).toBe("loading");
    // No environment at all, or only failed ones, is not "empty".
    expect(summarizeFeedCoverage([]).kind).toBe("unavailable");
    expect(summarizeFeedCoverage([feed("Mac", "unavailable")]).kind).toBe("unavailable");
    const partial = summarizeFeedCoverage([
      feed("Mac", "ready"),
      feed("Server", "stale"),
      feed("Laptop", "unavailable"),
      feed("Mini", "loading"),
    ]);
    expect(partial).toEqual({
      kind: "partial",
      loading: ["Mini"],
      stale: ["Server"],
      unavailable: ["Laptop"],
    });
    expect(summarizeFeedCoverage([feed("Mac", "ready"), feed("Server", "ready")]).kind).toBe(
      "complete",
    );
  });
});

describe("formatAgo", () => {
  it("formats compact ages and tolerates missing or future times", () => {
    const nowMs = Date.parse(NOW);
    expect(formatAgo(null, nowMs)).toBe("");
    expect(formatAgo("2026-12-10T11:59:30.000Z", nowMs)).toBe("now");
    expect(formatAgo("2026-12-10T13:00:00.000Z", nowMs)).toBe("now");
    expect(formatAgo("2026-12-10T11:15:00.000Z", nowMs)).toBe("45m");
    expect(formatAgo("2026-12-09T12:00:00.000Z", nowMs)).toBe("24h");
    expect(formatAgo("2026-12-07T12:00:00.000Z", nowMs)).toBe("3d");
  });
});

it("keeps the latest completed scheduled briefing through later chat, a failed run and a refresh", () => {
  const at = DateTime.makeUnsafe(NOW);
  const turn = (ordinal: number, task: string | undefined, status = "completed") => ({
    run: {
      id: `r${ordinal}`,
      ordinal,
      userMessageId: `m${ordinal}`,
      status,
      completedAt: status === "running" ? null : at,
    },
    messages: [
      { role: "user", id: `m${ordinal}`, scheduledTaskId: task },
      {
        role: "assistant",
        runId: `r${ordinal}`,
        text: `HOME BRIEFING\nNext Report ${ordinal}`,
        streaming: false,
      },
    ],
  });
  const turns = [
    turn(1, "am"),
    turn(2, "noon"),
    turn(3, undefined),
    turn(4, "other"),
    turn(5, "pm", "failed"),
    turn(6, "am", "running"),
  ];
  const projection = {
    runs: turns.map((t) => t.run),
    messages: turns.flatMap((t) => t.messages),
  } as unknown as Parameters<typeof latestBriefing>[0];
  const tasks = ["am", "noon", "pm"].map((id) => ({ id: id as ScheduledTask["id"] }));
  expect(latestBriefing(projection, tasks)).toEqual({
    answer: { at: NOW, lines: ["Next Report 2"] },
    working: true,
    held: false,
    failed: true,
  });

  const resumed = projection.runs[3]!;
  const continued = projection.runs[2]!;
  const pending = projection.runs[5]!;
  expect(
    latestBriefing(
      {
        ...projection,
        runs: [
          projection.runs[0]!,
          { ...continued, restartContinuationOfRunId: projection.runs[0]!.id },
          { ...resumed, usageLimitContinuationOfRunId: continued.id },
          { ...pending, queueHeld: true, status: "queued" },
        ],
      },
      tasks,
    ),
  ).toEqual({
    answer: { at: NOW, lines: ["Next Report 4"] },
    working: false,
    held: true,
    failed: false,
  });
});

// Custom (tkstang/home-hidden): Home applies the sidebar's Filters before every panel.
describe("listedBySidebarFilters", () => {
  const unread = {
    latestRun: completedRun("2026-12-10T10:00:00.000Z"),
    lastVisitedAt: "2026-12-10T09:30:00.000Z",
  };
  const threads = [
    // A thread-title rule hides the first three; the fourth sits in an explicitly hidden project.
    thread("asks", { title: "[bot] asks", hasPendingUserInput: true }),
    thread("approves", { title: "[bot] approves", hasPendingApprovals: true }),
    thread("done", { title: "[bot] done", ...unread }),
    thread("hidden-pr", { projectId: "project-hidden", pullRequests: [prLink(1, {})] }),
    thread("automation-pr", { pullRequests: [prLink(2, {})] }),
    thread("pinned-automation-pr", { pullRequests: [prLink(3, {})] }),
    thread("plain-pr", { pullRequests: [prLink(4, {})] }),
  ].map((shell) => ({ ...shell, pinnedAt: shell.id === "pinned-automation-pr" ? NOW : null }));
  const filters = compileHiddenFilters({
    hiddenRules: [
      {
        id: "bots",
        target: "thread",
        pattern: "^\\[bot\\]",
        caseSensitive: false,
        enabled: true,
        action: "hide",
      },
    ],
    hiddenProjectKeys: ["env-a:project-hidden"],
    hiddenThreadKeys: [],
  });
  const rows = describeSidebarFilterRows(threads, {
    classify: filters.classify,
    automationKeys: new Set(["env-a:automation-pr", "env-a:pinned-automation-pr"]),
    projectNameOf: () => null,
  });
  const listed = (toggles: Partial<SidebarFilterToggles> = {}) =>
    listedBySidebarFilters(
      threads,
      resolveSpacelessFilteredKeys(rows, {
        showHiddenProjects: false,
        showHiddenThreads: false,
        showAutomations: false,
        ...toggles,
      }),
    );
  const prNumbers = (list: ReadonlyArray<HomeThread>) =>
    deriveOpenPullRequests(list)
      .map((item) => item.number)
      .toSorted();
  const waitingIds = (list: ReadonlyArray<HomeThread>) =>
    deriveWaitingForYou(list, { now: NOW })
      .map((item) => item.threadId as string)
      .toSorted();

  it("keeps hidden threads waiting on the user, drops other hidden rows and automations", () => {
    const list = listed();
    expect(waitingIds(list)).toEqual(["approves", "asks"]);
    // A pinned automation stays listed, as in the sidebar.
    expect(prNumbers(list)).toEqual([3, 4]);
  });

  it("each Filters toggle brings back its own rows", () => {
    expect(prNumbers(listed({ showHiddenProjects: true }))).toEqual([1, 3, 4]);
    expect(prNumbers(listed({ showAutomations: true }))).toEqual([2, 3, 4]);
    expect(waitingIds(listed({ showHiddenThreads: true }))).toEqual(["approves", "asks", "done"]);
  });
});
