import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { useConnectedEnvironmentIds } from "~/state/environments";
import { environmentIdsKey } from "~/state/environmentAtomList";
import { serverEnvironment } from "~/state/server";
import { environmentThreadShells } from "~/state/threads";

import { AUTOMATION_KEYS_SEPARATOR, makeAutomationKeysAtomFamily } from "./automationKeysAtom";

const NO_KEYS: ReadonlySet<string> = new Set();
const NO_KEYS_ATOM = Atom.make((): ReadonlySet<string> => NO_KEYS);

/**
 * Raw V2 shells keep `createdBy`, `creationSource` and `tags`, which the sidebar model drops.
 * They are read for every environment that still lists rows; task lists only for connected ones.
 */
const automationKeysAtom = makeAutomationKeysAtomFamily({
  tasks: (environmentId) => serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  threads: (environmentId) => environmentThreadShells.environmentThreadsAtom(environmentId),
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
  ].join(AUTOMATION_KEYS_SEPARATOR);
  return useAtomValue(input.enabled ? automationKeysAtom(key) : NO_KEYS_ATOM);
}
