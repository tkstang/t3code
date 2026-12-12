import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { AUTOMATION_KEYS_SEPARATOR, makeAutomationKeysAtomFamily } from "./automationKeysAtom";
import type { AutomationShellInput, AutomationTaskInput } from "./automationThreads.logic";

const projectId = ProjectId.make("project-1");
const local = EnvironmentId.make("local");
const remote = EnvironmentId.make("remote");

const runTask = {
  id: "task-1",
  title: "Hourly PR check",
  projectId,
  threadId: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  schedule: { type: "interval", intervalMs: 3_600_000 },
  createdBy: "user",
  creationSource: "web",
  lastRunAt: "2026-12-02T10:00:00.000Z",
} as unknown as AutomationTaskInput;

const runThread: AutomationShellInput = {
  id: ThreadId.make("run-1"),
  projectId,
  title: "Hourly PR check",
  createdBy: "user",
  creationSource: "web",
  createdAt: new Date("2026-12-02T10:00:00.000Z") as never,
  latestUserMessageAt: "2026-12-02T10:00:01.000Z",
  latestUserAuthoredMessageAt: null,
};

type TaskResult = AsyncResult.AsyncResult<
  { readonly tasks: ReadonlyArray<AutomationTaskInput> },
  unknown
>;

const keyOf = (rows: EnvironmentId[], connected: EnvironmentId[]) =>
  [rows.join("\n"), connected.join("\n"), "0"].join(AUTOMATION_KEYS_SEPARATOR);

describe("makeAutomationKeysAtomFamily", () => {
  it("keeps a disconnected host's last task index while its rows are still listed", () => {
    const tasks = new Map<EnvironmentId, Atom.Writable<TaskResult>>([
      [local, Atom.make<TaskResult>(AsyncResult.success({ tasks: [] }))],
      [remote, Atom.make<TaskResult>(AsyncResult.success({ tasks: [runTask] }))],
    ]);
    const threads = new Map<EnvironmentId, Atom.Atom<ReadonlyArray<AutomationShellInput>>>([
      [local, Atom.make<ReadonlyArray<AutomationShellInput>>([])],
      [remote, Atom.make<ReadonlyArray<AutomationShellInput>>([runThread])],
    ]);
    const family = makeAutomationKeysAtomFamily({
      tasks: (environmentId) => tasks.get(environmentId)!,
      threads: (environmentId) => threads.get(environmentId)!,
    });
    const registry = AtomRegistry.make();

    const connected = family(keyOf([local, remote], [local, remote]));
    const unmountConnected = registry.mount(connected);
    expect([...registry.get(connected)]).toEqual(["remote:run-1"]);
    unmountConnected();

    // The remote host drops: the connected list, and so the key, changes; its rows stay listed.
    const dropped = family(keyOf([local, remote], [local]));
    const unmountDropped = registry.mount(dropped);
    expect([...registry.get(dropped)]).toEqual(["remote:run-1"]);
    unmountDropped();
    registry.dispose();
  });
});
