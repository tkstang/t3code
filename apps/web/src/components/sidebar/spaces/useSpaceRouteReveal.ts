import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { useUiStateStore } from "~/uiStateStore";

import { isEmptySpaceScope, resolveHeldSelection } from "./sidebarSpaces.logic";
import { useSidebarSpacesStore } from "./sidebarSpacesStore";

export interface SpaceRouteReveal {
  /** Whether the route reveal should widen (and persist) the scope to All, as upstream does. */
  readonly widensScope: boolean;
  /** The scope the sidebar lists: the Space's, plus the open thread's project while revealed. */
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  /** The out-of-Space project added only to list the open thread; its other rows stay hidden. */
  readonly revealProjectKey: string | null;
  /** The held Space has no projects: the sidebar lists only the open thread. */
  readonly spaceIsEmpty: boolean;
}

/**
 * Upstream widens the project filter to All, and saves it, when history, a link or the palette
 * opens a thread the filter hides. While a Space is selected, keep the Space and list the open
 * thread in place instead, for as long as it stays open.
 */
export function useSpaceRouteReveal(input: {
  readonly widensScope: boolean;
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  readonly routeThread: Pick<EnvironmentThreadShell, "environmentId" | "projectId"> | undefined;
}): SpaceRouteReveal {
  const persistedScopeKeys = useUiStateStore((store) => store.sidebarProjectScopeKeys);
  const spaces = useSidebarSpacesStore((state) => state.spaces);
  const selection = useSidebarSpacesStore((state) => state.selection);
  const held = resolveHeldSelection({ spaces, selection }, persistedScopeKeys);
  if (held === null) {
    return { ...input, revealProjectKey: null, spaceIsEmpty: false };
  }
  const spaceIsEmpty = isEmptySpaceScope(held.appliedKeys);
  const routeProjectKey =
    input.routeThread === undefined
      ? null
      : `${input.routeThread.environmentId}:${input.routeThread.projectId}`;
  const revealProjectKey =
    routeProjectKey !== null &&
    input.scopedProjectKeys !== null &&
    !input.scopedProjectKeys.has(routeProjectKey)
      ? routeProjectKey
      : null;
  return {
    widensScope: false,
    scopedProjectKeys:
      revealProjectKey === null
        ? input.scopedProjectKeys
        : new Set([...input.scopedProjectKeys!, revealProjectKey]),
    revealProjectKey,
    spaceIsEmpty,
  };
}
