import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import {
  buildAutomationTaskIndex,
  collectAutomationThreadKeys,
  EMPTY_AUTOMATION_TASK_INDEX,
  type AutomationShellInput,
  type AutomationTaskIndex,
  type AutomationTaskInput,
} from "./automationThreads.logic";

export const AUTOMATION_KEYS_SEPARATOR = "\u0001";
const NO_KEYS: ReadonlySet<string> = new Set();

export interface AutomationKeysAtomSources {
  /** One environment's live task list. */
  readonly tasks: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<
    AsyncResult.AsyncResult<{ readonly tasks: ReadonlyArray<AutomationTaskInput> }, unknown>
  >;
  /** One environment's raw V2 thread shells. */
  readonly threads: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<ReadonlyArray<AutomationShellInput>>;
}

/**
 * Keys are `rowEnvironmentIds \u0001 connectedEnvironmentIds \u0001 includeAgentLaunched`. Each host's
 * last task index is held by the family, not by one key's atom: a host that disconnects
 * changes the key, and its rows, still listed, must keep their classification.
 */
export function makeAutomationKeysAtomFamily(sources: AutomationKeysAtomSources) {
  const lastIndexByEnvironment = new Map<EnvironmentId, AutomationTaskIndex>();
  const tasksList = Atom.family((connectedKey: string) =>
    Atom.make((get) =>
      connectedKey === ""
        ? []
        : (connectedKey.split("\n") as EnvironmentId[]).map((id) => get(sources.tasks(id))),
    ),
  );
  return Atom.family((key: string) => {
    const [rowKey, connectedKey, includeAgentLaunched] = key.split(AUTOMATION_KEYS_SEPARATOR) as [
      string,
      string,
      string,
    ];
    let previous: ReadonlySet<string> = NO_KEYS;
    return Atom.make((get): ReadonlySet<string> => {
      if (rowKey === "") return NO_KEYS;
      const connectedIds = connectedKey === "" ? [] : (connectedKey.split("\n") as EnvironmentId[]);
      const taskResults = get(tasksList(connectedKey));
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
          threads: get(sources.threads(environmentId)),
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
}
