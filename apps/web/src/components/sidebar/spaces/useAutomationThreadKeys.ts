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
} from "./automationThreads.logic";

const NO_KEYS: ReadonlySet<string> = new Set();
const NO_KEYS_ATOM = Atom.make((): ReadonlySet<string> => NO_KEYS);

/**
 * One atom per (environments, agent option): reads raw V2 shells, which keep `createdBy`,
 * `creationSource` and `tags` that the sidebar's EnvironmentThreadShell model drops, and the
 * live scheduled task list the Settings page and thread Automations card already subscribe to.
 */
const automationKeysAtom = Atom.family((key: string) => {
  const [environmentKey, includeAgentLaunched] = key.split("\u0001") as [string, string];
  const tasksAtom = environmentAtomList("custom-automation-tasks", (environmentId) =>
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  )(environmentKey);
  let previous: ReadonlySet<string> = NO_KEYS;
  return Atom.make((get): ReadonlySet<string> => {
    if (environmentKey === "") return NO_KEYS;
    const environmentIds = environmentKey.split("\n") as EnvironmentId[];
    const taskResults = get(tasksAtom);
    const next = collectAutomationThreadKeys(
      environmentIds.map((environmentId, index) => {
        const result = taskResults[index];
        const tasks = result ? (AsyncResult.getOrElse(result, () => null)?.tasks ?? []) : [];
        return {
          environmentId,
          threads: get(environmentThreadShells.environmentThreadsAtom(environmentId)),
          index: tasks.length > 0 ? buildAutomationTaskIndex(tasks) : EMPTY_AUTOMATION_TASK_INDEX,
        };
      }),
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
}): ReadonlySet<string> {
  const connectedIds = useConnectedEnvironmentIds();
  const key = `${environmentIdsKey(connectedIds)}\u0001${input.includeAgentLaunched ? "1" : "0"}`;
  return useAtomValue(input.enabled ? automationKeysAtom(key) : NO_KEYS_ATOM);
}
