import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";

import { useConnectedEnvironmentIds } from "~/state/environments";
import { environmentIdsKey } from "~/state/environmentAtomList";
import { serverEnvironment } from "~/state/server";
import { environmentThreadShells } from "~/state/threads";

import { AUTOMATION_KEYS_SEPARATOR, makeAutomationKeysAtomFamily } from "./automationKeysAtom";

/**
 * Raw V2 shells keep `createdBy`, `creationSource` and `tags`, which the sidebar model drops.
 * They are read for every environment that still lists rows; task lists only for connected ones.
 */
const automationKeysAtom = makeAutomationKeysAtomFamily({
  tasks: (environmentId) => serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  threads: (environmentId) => environmentThreadShells.environmentThreadsAtom(environmentId),
});

/** Sidebar keys (`environmentId:threadId`) of automation threads. */
export function useAutomationThreadKeys(input: {
  readonly rowEnvironmentIds: ReadonlyArray<EnvironmentId>;
}): ReadonlySet<string> {
  const connectedIds = useConnectedEnvironmentIds();
  const key = [environmentIdsKey(input.rowEnvironmentIds), environmentIdsKey(connectedIds)].join(
    AUTOMATION_KEYS_SEPARATOR,
  );
  return useAtomValue(automationKeysAtom(key));
}
