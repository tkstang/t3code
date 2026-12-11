import type {
  EnvironmentId,
  ProjectId,
  ScheduledTask,
  ThreadId,
  ThreadPullRequestLink,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveOpenPullRequests,
  deriveRecentAutomationRuns,
  deriveWaitingForYou,
  formatAgo,
  pullRequestAttention,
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
