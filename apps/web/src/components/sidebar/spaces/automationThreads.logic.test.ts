import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildAutomationTaskIndex,
  classifyAutomationThread,
  collectAutomationThreadKeys,
  filterAutomationThreads,
  type AutomationFilterThread,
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

const noAgents = { includeAgentLaunched: false };

describe("classifyAutomationThread", () => {
  it("a thread a recurring task is bound to is an automation; a one-shot wake is not", () => {
    const bound = ThreadId.make("bound");
    const woken = ThreadId.make("woken");
    const index = buildAutomationTaskIndex([
      task({ threadId: bound }),
      task({ id: "wake" as never, threadId: woken, schedule: { type: "once" } as never }),
    ]);
    expect(classifyAutomationThread(shell({ id: bound }), index, noAgents)).toBe("scheduled-bound");
    expect(classifyAutomationThread(shell({ id: woken }), index, noAgents)).toBeNull();
  });

  it("a per-run thread matches its task by project and title, even when the user made the task", () => {
    const index = buildAutomationTaskIndex([task({})]);
    expect(classifyAutomationThread(shell({ title: "Hourly PR check" }), index, noAgents)).toBe(
      "scheduled-run",
    );
    expect(
      classifyAutomationThread(
        shell({ title: "Hourly PR check", projectId: otherProject }),
        index,
        noAgents,
      ),
    ).toBeNull();
    // Same title, but the thread predates the task: the user's own thread.
    expect(
      classifyAutomationThread(
        shell({
          title: "Hourly PR check",
          createdAt: new Date("2026-11-01T00:00:00.000Z") as never,
        }),
        index,
        noAgents,
      ),
    ).toBeNull();
  });

  it("agent-launched threads count only when opted in; tags always count", () => {
    const index = buildAutomationTaskIndex([]);
    const launched = shell({ createdBy: "agent", creationSource: "mcp" });
    expect(classifyAutomationThread(launched, index, noAgents)).toBeNull();
    expect(classifyAutomationThread(launched, index, { includeAgentLaunched: true })).toBe(
      "agent-launched",
    );
    expect(classifyAutomationThread(shell({ tags: ["automation"] }), index, noAgents)).toBe(
      "tagged",
    );
  });

  it("collects sidebar keys in environmentId:threadId form", () => {
    const keys = collectAutomationThreadKeys(
      [
        {
          environmentId: env,
          threads: [shell({ title: "Hourly PR check" }), shell({ id: ThreadId.make("t2") })],
          index: buildAutomationTaskIndex([task({})]),
        },
      ],
      noAgents,
    );
    expect([...keys]).toEqual(["env-1:thread-1"]);
  });
});

describe("filterAutomationThreads", () => {
  const row = (key: string, overrides: Partial<AutomationFilterThread> = {}) => ({
    key,
    pinnedAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    ...overrides,
  });
  const threads = [
    row("env-1:mine"),
    row("env-1:quiet-run"),
    row("env-1:asking", { hasPendingUserInput: true }),
    row("env-1:pinned", { pinnedAt: "2026-12-01T00:00:00.000Z" }),
    row("env-1:open"),
  ];
  const automationKeys = new Set(["env-1:quiet-run", "env-1:asking", "env-1:pinned", "env-1:open"]);
  const run = (mode: "show" | "hide" | "only") =>
    filterAutomationThreads(threads, {
      mode,
      automationKeys,
      routeThreadKey: "env-1:open",
      describe: (thread) => thread,
    }).map((thread) => thread.key);

  it("hide keeps automations that are pinned, open, or waiting on the user", () => {
    expect(run("hide")).toEqual(["env-1:mine", "env-1:asking", "env-1:pinned", "env-1:open"]);
  });

  it("only is the Automations view", () => {
    expect(run("only")).toEqual(["env-1:quiet-run", "env-1:asking", "env-1:pinned", "env-1:open"]);
  });

  it("show returns the same list", () => {
    expect(
      filterAutomationThreads(threads, {
        mode: "show",
        automationKeys,
        routeThreadKey: null,
        describe: (thread) => thread,
      }),
    ).toBe(threads);
  });
});
