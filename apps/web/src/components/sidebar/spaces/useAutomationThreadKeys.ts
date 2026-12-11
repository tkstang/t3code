import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { useConnectedEnvironmentIds } from "~/state/environments";
import { environmentAtomList, environmentIdsKey } from "~/state/environmentAtomList";
import { serverEnvironment } from "~/state/server";
import { environmentThreadShells } from "~/state/threads";

import {
  buildAutomationTaskIndex,
  collectAutomationThreadKeys,
  EMPTY_AUTOMATION_TASK_INDEX,
  type AutomationTaskIndex,
} from "./automationThreads.logic";

const NO_KEYS: ReadonlySet<string> = new Set();
const NO_KEYS_ATOM = Atom.make((): ReadonlySet<string> => NO_KEYS);
const SEPARATOR = "\u0001";

/**
 * Raw V2 shells keep `createdBy`, `creationSource` and `tags`, which the sidebar model drops.
 * They are read for every environment that still lists rows, and a host's last task list is
 * kept while it is away, so a dropped host does not unhide its automations.
 */
const automationKeysAtom = Atom.family((key: string) => {
  const [rowKey, connectedKey, includeAgentLaunched] = key.split(SEPARATOR) as [
    string,
    string,
    string,
  ];
  const tasksAtom = environmentAtomList("custom-automation-tasks", (environmentId) =>
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  )(connectedKey);
  const lastIndexByEnvironment = new Map<EnvironmentId, AutomationTaskIndex>();
  let previous: ReadonlySet<string> = NO_KEYS;
  return Atom.make((get): ReadonlySet<string> => {
    if (rowKey === "") return NO_KEYS;
    const connectedIds = connectedKey === "" ? [] : (connectedKey.split("\n") as EnvironmentId[]);
    const taskResults = get(tasksAtom);
    connectedIds.forEach((environmentId, index) => {
      const result = taskResults[index];
      const tasks = result ? AsyncResult.getOrElse(result, () => null)?.tasks : undefined;
      if (tasks !== undefined) {
        lastIndexByEnvironment.set(
          environmentId,
          tasks.length > 0 ? buildAutomationTaskIndex(tasks) : EMPTY_AUTOMATION_TASK_INDEX,
        );
      }
    });
    const next = collectAutomationThreadKeys(
      (rowKey.split("\n") as EnvironmentId[]).map((environmentId) => ({
        environmentId,
        threads: get(environmentThreadShells.environmentThreadsAtom(environmentId)),
        index: lastIndexByEnvironment.get(environmentId) ?? EMPTY_AUTOMATION_TASK_INDEX,
      })),
      { includeAgentLaunched: includeAgentLaunched === "1" },
    );
    // Keep identity across streaming ticks so the sidebar does not re-filter for nothing.
    if (next.size === previous.size && [...next].every((k) => previous.has(k))) return previous;
    previous = next;
    return next;
  }).pipe(Atom.withLabel(`custom-automation-thread-keys:${key}`));
});

/** Sidebar keys (`environmentId:threadId`) of automation threads; empty while the filter is off. */
export function useAutomationThreadKeys(input: {
  readonly enabled: boolean;
  readonly includeAgentLaunched: boolean;
  readonly rowEnvironmentIds: ReadonlyArray<EnvironmentId>;
}): ReadonlySet<string> {
  const connectedIds = useConnectedEnvironmentIds();
  const key = [
    environmentIdsKey(input.rowEnvironmentIds),
    environmentIdsKey(connectedIds),
    input.includeAgentLaunched ? "1" : "0",
  ].join(SEPARATOR);
  return useAtomValue(input.enabled ? automationKeysAtom(key) : NO_KEYS_ATOM);
}
