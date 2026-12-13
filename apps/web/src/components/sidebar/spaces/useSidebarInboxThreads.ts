import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts";

import { automationThreadNeedsUser, resolveHiddenInboxKeys } from "./automationThreads.logic";
import { useSidebarSpacesStore } from "./sidebarSpacesStore";
import { useAutomationThreadKeys } from "./useAutomationThreadKeys";
import type { SpaceRouteReveal } from "./useSpaceRouteReveal";

export interface SidebarInboxHiding {
  /** Rows to take out of the sidebar sections after partitioning. */
  readonly hiddenKeys: ReadonlySet<string>;
  /** The hidden rows the automation badge counts. */
  readonly automationKeys: ReadonlySet<string>;
}

const threadKey = (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

/**
 * The one sidebar hook for the automation filter and a Space's in-place reveal: decides which
 * of the sidebar's rows its sections leave out. The rows themselves still reach the partition,
 * so the Working observer and Settled counts see them. Search ignores the automation filter within the Space.
 */
export function useSidebarInboxThreads(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly isSearching: boolean;
  readonly routeThreadKey: string | null;
  readonly spaceReveal: Pick<SpaceRouteReveal, "includes" | "revealOpenThread">;
}): SidebarInboxHiding | null {
  const mode = useSidebarSpacesStore((state) => state.automationFilter);
  const includeAgentLaunched = useSidebarSpacesStore((state) => state.hideAgentLaunched);
  const rowEnvironmentIds = [
    ...new Set(input.threads.map((thread) => thread.environmentId)),
  ].toSorted() as EnvironmentId[];
  const automationKeys = useAutomationThreadKeys({
    enabled: mode !== "show",
    includeAgentLaunched,
    rowEnvironmentIds,
  });
  const { includes } = input.spaceReveal;
  const hiddenAutomation = input.isSearching
    ? new Set<string>()
    : resolveHiddenInboxKeys(input.threads, {
        mode,
        automationKeys,
        routeThreadKey: input.routeThreadKey,
        describe: (thread) => ({
          key: threadKey(thread),
          pinnedAt: thread.pinnedAt,
          needsUser: automationThreadNeedsUser(thread),
        }),
      });
  if (!includes) {
    return hiddenAutomation.size === 0
      ? null
      : { hiddenKeys: hiddenAutomation, automationKeys: hiddenAutomation };
  }
  // An empty Space lists nothing; a revealed out-of-Space thread lists alone.
  const hiddenKeys = new Set(hiddenAutomation);
  const counted = new Set(hiddenAutomation);
  for (const thread of input.threads) {
    const key = threadKey(thread);
    if (input.spaceReveal.revealOpenThread && !input.isSearching && key === input.routeThreadKey)
      continue;
    if (!includes(thread)) {
      counted.delete(key);
      hiddenKeys.add(key);
    }
  }
  return { hiddenKeys, automationKeys: counted };
}
