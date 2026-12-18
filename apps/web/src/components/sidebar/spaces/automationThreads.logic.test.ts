import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";

import {
  buildAutomationTaskIndex,
  classifyAutomationThread,
  automationThreadNeedsUser,
  collectAutomationThreadKeys,
  hideSidebarInboxRows,
  dimsWhenListed,
  resolveHiddenInboxKeys,
  type AutomationAttentionInput,
  type SidebarFilterThread,
  type AutomationShellInput,
  type AutomationTaskInput,
} from "./automationThreads.logic";

const projectId = ProjectId.make("project-1");
const otherProject = ProjectId.make("project-2");
const env = EnvironmentId.make("env-1");

const task = (overrides: Partial<AutomationTaskInput>): AutomationTaskInput =>
  ({
    id: "task-1",
    title: "Hourly PR check",
    projectId,
    threadId: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    schedule: { type: "interval", intervalMs: 3_600_000 },
    createdBy: "user",
    creationSource: "web",
    lastRunAt: "2026-12-02T10:00:00.000Z",
    ...overrides,
  }) as AutomationTaskInput;

const shell = (overrides: Partial<AutomationShellInput>): AutomationShellInput => ({
  id: ThreadId.make("thread-1"),
  projectId,
  title: "Fix the login bug",
  createdBy: "user",
  creationSource: "web",
  createdAt: new Date("2026-12-02T10:00:00.000Z") as unknown as AutomationShellInput["createdAt"],
  ...overrides,
});

/** A run thread as the scheduler leaves it: user-role prompt, nothing a person typed. */
const runShell = (overrides: Partial<AutomationShellInput>): AutomationShellInput =>
  shell({
    latestUserMessageAt: new Date("2026-12-02T10:00:01.000Z"),
    latestUserAuthoredMessageAt: null,
    ...overrides,
  });

describe("classifyAutomationThread", () => {
  it("a thread a recurring task is bound to is an automation; a one-shot wake is not", () => {
    const bound = ThreadId.make("bound");
    const woken = ThreadId.make("woken");
    const index = buildAutomationTaskIndex([
      task({ threadId: bound, threadMode: "fresh_session" }),
      task({ id: "wake" as never, threadId: woken, schedule: { type: "once" } as never }),
    ]);
    expect(classifyAutomationThread(shell({ id: bound }), index)).toBe("scheduled-bound");
    expect(classifyAutomationThread(shell({ id: woken }), index)).toBeNull();
  });

  it("a bound recurring task counts only when each run starts a fresh session", () => {
    const fresh = ThreadId.make("fresh");
    const looped = ThreadId.make("looped");
    const legacy = ThreadId.make("legacy");
    const index = buildAutomationTaskIndex([
      task({ id: "fresh" as never, threadId: fresh, threadMode: "fresh_session" }),
      task({ id: "loop" as never, threadId: looped, threadMode: "continue" }),
      task({ id: "legacy" as never, threadId: legacy, threadMode: undefined }),
    ]);
    expect(classifyAutomationThread(shell({ id: fresh }), index)).toBe("scheduled-bound");
    expect(classifyAutomationThread(shell({ id: looped }), index)).toBeNull();
    expect(classifyAutomationThread(shell({ id: legacy }), index)).toBeNull();
  });

  it("a per-run thread matches its task by project, title and creator, between creation and last run", () => {
    const index = buildAutomationTaskIndex([task({})]);
    expect(classifyAutomationThread(runShell({ title: "Hourly PR check" }), index)).toBe(
      "scheduled-run",
    );
    // An older run, between the task's creation and its last run.
    expect(
      classifyAutomationThread(
        runShell({
          title: "Hourly PR check",
          createdAt: new Date("2026-12-01T15:00:00.000Z") as never,
        }),
        index,
      ),
    ).toBe("scheduled-run");
    expect(
      classifyAutomationThread(
        runShell({ title: "Hourly PR check", projectId: otherProject }),
        index,
      ),
    ).toBeNull();
    // Same title, but the thread predates the task: the user's own thread.
    expect(
      classifyAutomationThread(
        runShell({
          title: "Hourly PR check",
          createdAt: new Date("2026-11-01T00:00:00.000Z") as never,
        }),
        index,
      ),
    ).toBeNull();
    // Made well after the task last ran: no run of it.
    expect(
      classifyAutomationThread(
        runShell({
          title: "Hourly PR check",
          createdAt: new Date("2026-12-02T11:00:00.000Z") as never,
        }),
        index,
      ),
    ).toBeNull();
    // A task that never ran has no run threads.
    expect(
      classifyAutomationThread(
        runShell({ title: "Hourly PR check" }),
        buildAutomationTaskIndex([task({ lastRunAt: null })]),
      ),
    ).toBeNull();
  });

  it("an agent-launched thread with a user task's title stays listed", () => {
    // MCP launches also leave a user-role message no person typed.
    const launched = runShell({
      title: "Hourly PR check",
      createdBy: "agent",
      creationSource: "mcp",
    });
    const index = buildAutomationTaskIndex([task({})]);
    expect(classifyAutomationThread(launched, index)).toBeNull();
    // A task an agent scheduled over MCP: its runs carry the same creator.
    const agentIndex = buildAutomationTaskIndex([
      task({ createdBy: "agent", creationSource: "mcp" }),
    ]);
    expect(classifyAutomationThread(launched, agentIndex)).toBe("scheduled-run");
  });

  it("a same-titled thread a person wrote in is never hidden by the title match", () => {
    const index = buildAutomationTaskIndex([task({ title: "Review PRs" })]);
    const manual = shell({
      title: "Review PRs",
      latestUserMessageAt: new Date("2026-12-02T10:00:01.000Z"),
      latestUserAuthoredMessageAt: new Date("2026-12-02T10:00:01.000Z"),
    });
    expect(classifyAutomationThread(manual, index)).toBeNull();
    // A fresh thread with no messages, or one from a server without the authored watermark.
    expect(classifyAutomationThread(shell({ title: "Review PRs" }), index)).toBeNull();
    expect(
      classifyAutomationThread(
        shell({ title: "Review PRs", latestUserMessageAt: new Date("2026-12-02T10:00:01.000Z") }),
        index,
      ),
    ).toBeNull();
  });

  it("agent-launched threads are not automations by themselves; tags always count", () => {
    const index = buildAutomationTaskIndex([]);
    const launched = shell({ createdBy: "agent", creationSource: "mcp" });
    expect(classifyAutomationThread(launched, index)).toBeNull();
    expect(classifyAutomationThread(shell({ tags: ["automation"] }), index)).toBe("tagged");
  });

  it("collects sidebar keys in environmentId:threadId form", () => {
    const keys = collectAutomationThreadKeys([
      {
        environmentId: env,
        threads: [runShell({ title: "Hourly PR check" }), runShell({ id: ThreadId.make("t2") })],
        index: buildAutomationTaskIndex([task({})]),
      },
    ]);
    expect([...keys]).toEqual(["env-1:thread-1"]);
  });
});

describe("automationThreadNeedsUser", () => {
  const base: AutomationAttentionInput = {
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    runtime: null,
    latestRun: null,
    lastVisitedAt: "2026-12-02T12:00:00.000Z",
  };

  it("matches the stock statuses that ask for the user", () => {
    expect(automationThreadNeedsUser(base)).toBe(false);
    expect(automationThreadNeedsUser({ ...base, hasPendingApprovals: true })).toBe(true);
    expect(automationThreadNeedsUser({ ...base, hasPendingUserInput: true })).toBe(true);
    expect(automationThreadNeedsUser({ ...base, pendingSubagentRequest: "approval" })).toBe(true);
    // A guest's message waits on the owner.
    expect(automationThreadNeedsUser({ ...base, pendingGuestMessageCount: 2 })).toBe(true);
    // From 6288 a wait on a manual step (no question card) reads "action", not "input".
    const manualStep = {
      ...base,
      hasPendingUserInput: true,
      pendingBackgroundTasks: [{ needsUserAction: true }],
    } as unknown as AutomationAttentionInput;
    expect(resolveThreadListRowStatus(manualStep)).toBe("action");
    expect(automationThreadNeedsUser(manualStep)).toBe(true);
  });

  it("keeps an unseen failure or usage limit, not one already opened", () => {
    const failedRuntime = {
      status: "failed",
      lastErrorClass: null,
    } as unknown as AutomationAttentionInput["runtime"];
    const failedRun = {
      status: "failed",
      completedAt: "2026-12-02T13:00:00.000Z",
    } as unknown as AutomationAttentionInput["latestRun"];
    expect(
      automationThreadNeedsUser({ ...base, runtime: failedRuntime, latestRun: failedRun }),
    ).toBe(true);
    expect(
      automationThreadNeedsUser({
        ...base,
        runtime: failedRuntime,
        latestRun: failedRun,
        lastVisitedAt: "2026-12-02T14:00:00.000Z",
      }),
    ).toBe(false);
    expect(
      automationThreadNeedsUser({
        ...base,
        runtime: { status: "failed", lastErrorClass: "usage_limit" } as never,
        latestRun: failedRun,
      }),
    ).toBe(true);
  });
});

describe("resolveHiddenInboxKeys", () => {
  const row = (key: string, overrides: Partial<SidebarFilterThread> = {}): SidebarFilterThread => ({
    key,
    pinnedAt: null,
    needsUser: false,
    automation: false,
    hiddenProject: false,
    hiddenThread: false,
    ...overrides,
  });
  const threads = [
    row("mine"),
    row("quiet-run", { automation: true }),
    row("asking", { automation: true, hiddenThread: true, needsUser: true }),
    row("pinned-run", { automation: true, pinnedAt: "2026-12-01T00:00:00.000Z" }),
    row("open", { automation: true, hiddenProject: true }),
    row("hidden-thread", { hiddenThread: true }),
    row("hidden-project", { hiddenProject: true }),
  ];
  const off = {
    automationsOnly: false,
    showHiddenProjects: false,
    showHiddenThreads: false,
    showAutomations: false,
  };
  const run = (options: typeof off) => [
    ...resolveHiddenInboxKeys(threads, {
      options,
      routeThreadKey: "open",
      describe: (thread) => thread,
    }),
  ];

  it("hides automations and hidden rows, but never the open thread or one waiting on the user", () => {
    expect(run(off)).toEqual(["quiet-run", "hidden-thread", "hidden-project"]);
  });

  it("each Filters toggle brings back only its own rows", () => {
    expect(run({ ...off, showAutomations: true })).toEqual(["hidden-thread", "hidden-project"]);
    expect(run({ ...off, showHiddenThreads: true })).toEqual(["quiet-run", "hidden-project"]);
    expect(run({ ...off, showHiddenProjects: true })).toEqual(["quiet-run", "hidden-thread"]);
  });

  it("the Automations Space lists every automation, hidden or not", () => {
    expect(run({ ...off, automationsOnly: true })).toEqual([
      "mine",
      "hidden-thread",
      "hidden-project",
    ]);
  });

  it("dims a listed hidden row, not one shown because it needs the user or in Automations", () => {
    expect(dimsWhenListed(row("t", { hiddenThread: true }), off)).toBe(true);
    expect(dimsWhenListed(row("t", { hiddenProject: true }), off)).toBe(true);
    expect(dimsWhenListed(row("t", { automation: true }), off)).toBe(false);
    expect(dimsWhenListed(row("t", { hiddenThread: true, needsUser: true }), off)).toBe(false);
    expect(
      dimsWhenListed(row("t", { hiddenThread: true }), { ...off, automationsOnly: true }),
    ).toBe(false);
  });
});

describe("hideSidebarInboxRows", () => {
  type Row = { readonly key: string; readonly project: string };
  const r = (key: string, project = "in-scope"): Row => ({ key, project });
  // The partition is already scoped: an out-of-scope automation never reaches it.
  const partition = {
    pinnedThreads: [] as Row[],
    activeThreads: [r("mine"), r("run-a")],
    workingThreads: [r("run-b")],
    snoozedThreads: [] as Row[],
    settledThreads: [r("old-run"), r("old-mine")],
    visibleThreads: [r("mine"), r("run-a"), r("run-b"), r("old-run"), r("old-mine")],
  };
  const hidden = new Set(["run-a", "run-b", "old-run", "out-of-scope-run"]);

  it("removes rows from the sections but leaves visibleThreads for loaded-row accounting", () => {
    const result = hideSidebarInboxRows(
      partition,
      { hiddenKeys: hidden, automationKeys: hidden },
      (row: Row) => row.key,
    );
    expect(result.activeThreads.map((row) => row.key)).toEqual(["mine"]);
    expect(result.workingThreads).toEqual([]);
    expect(result.settledThreads.map((row) => row.key)).toEqual(["old-mine"]);
    expect(result.visibleThreads).toBe(partition.visibleThreads);
  });

  it("counts only hidden automation rows in the scoped partition", () => {
    const result = hideSidebarInboxRows(
      partition,
      { hiddenKeys: new Set([...hidden, "mine"]), automationKeys: hidden },
      (row: Row) => row.key,
    );
    // out-of-scope-run is hidden but not in this partition; mine is hidden by a Space, not counted.
    expect(result.hiddenInboxCount).toBe(3);
  });

  it("also filters a Needs Input section when the partition has one", () => {
    const withNeedsInput = {
      ...partition,
      needsInputThreads: [r("human-approval"), r("run-question")],
    };
    const hiding = new Set(["human-approval"]);
    const result = hideSidebarInboxRows(
      withNeedsInput,
      { hiddenKeys: hiding, automationKeys: new Set<string>() },
      (row: Row) => row.key,
    );
    expect(result.needsInputThreads?.map((row) => row.key)).toEqual(["run-question"]);
    expect(
      "needsInputThreads" in
        hideSidebarInboxRows(
          partition,
          { hiddenKeys: hiding, automationKeys: hiding },
          (row: Row) => row.key,
        ),
    ).toBe(false);
  });

  it("takes hidden rows out of the search list without counting them again", () => {
    const withSearch = { ...partition, searchableThreads: partition.visibleThreads };
    const result = hideSidebarInboxRows(
      withSearch,
      { hiddenKeys: hidden, automationKeys: hidden },
      (row: Row) => row.key,
    );
    expect(result.searchableThreads?.map((row) => row.key)).toEqual(["mine", "old-mine"]);
    expect(result.hiddenInboxCount).toBe(3);
  });
});
