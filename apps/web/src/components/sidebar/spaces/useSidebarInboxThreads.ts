import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { filterAutomationThreads } from "./automationThreads.logic";
import { useSidebarSpacesStore } from "./sidebarSpacesStore";
import { useAutomationThreadKeys } from "./useAutomationThreadKeys";

type InboxThread = Pick<
  EnvironmentThreadShell,
  | "environmentId"
  | "id"
  | "pinnedAt"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "hasActionableProposedPlan"
  | "pendingSubagentRequest"
>;

/**
 * The one sidebar hook for the automation filter: takes the threads the sidebar would
 * list and returns what its sections should partition. Search always sees every thread.
 */
export function useSidebarInboxThreads<T extends InboxThread>(input: {
  readonly threads: ReadonlyArray<T>;
  readonly isSearching: boolean;
  readonly routeThreadKey: string | null;
}): { readonly inboxThreads: ReadonlyArray<T>; readonly hiddenAutomationCount: number } {
  const mode = useSidebarSpacesStore((state) => state.automationFilter);
  const includeAgentLaunched = useSidebarSpacesStore((state) => state.hideAgentLaunched);
  const automationKeys = useAutomationThreadKeys({
    enabled: mode !== "show",
    includeAgentLaunched,
  });
  if (mode === "show" || input.isSearching) {
    return { inboxThreads: input.threads, hiddenAutomationCount: 0 };
  }
  const inboxThreads = filterAutomationThreads(input.threads, {
    mode,
    automationKeys,
    routeThreadKey: input.routeThreadKey,
    describe: (thread) => ({
      key: scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      pinnedAt: thread.pinnedAt,
      hasPendingApprovals: thread.hasPendingApprovals,
      hasPendingUserInput: thread.hasPendingUserInput,
      hasActionableProposedPlan: thread.hasActionableProposedPlan,
      pendingSubagentRequest: thread.pendingSubagentRequest,
    }),
  });
  return {
    inboxThreads,
    hiddenAutomationCount: mode === "hide" ? input.threads.length - inboxThreads.length : 0,
  };
}
