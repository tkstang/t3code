import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { useUiStateStore } from "~/uiStateStore";

import {
  isEmptySpaceScope,
  resolveHeldSelection,
  resolveHeldSpaceReveal,
  type HeldSpaceReveal,
} from "./sidebarSpaces.logic";
import { useSidebarSpacesStore } from "./sidebarSpacesStore";

export interface SpaceRouteReveal extends HeldSpaceReveal<SidebarProjectSnapshot> {
  /** Whether the route reveal should widen (and persist) the scope to All, as upstream does. */
  readonly widensScope: boolean;
  /** The held Space has no projects: the sidebar lists only the open thread. */
  readonly spaceIsEmpty: boolean;
}

/**
 * Upstream widens the project filter to All, and saves it, when history, a link or the palette
 * opens a thread the filter hides. While a Space is selected, keep the Space and list the open
 * thread in place instead, in its own folder in the folder layout, for as long as it stays open.
 */
export function useSpaceRouteReveal(input: {
  readonly widensScope: boolean;
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  readonly spaceProjectGroups: ReadonlyArray<SidebarProjectSnapshot>;
  readonly allProjectGroups: ReadonlyArray<SidebarProjectSnapshot>;
  readonly routeThread: Pick<EnvironmentThreadShell, "environmentId" | "projectId"> | undefined;
}): SpaceRouteReveal {
  const persistedScopeKeys = useUiStateStore((store) => store.sidebarProjectScopeKeys);
  const spaces = useSidebarSpacesStore((state) => state.spaces);
  const selection = useSidebarSpacesStore((state) => state.selection);
  const held = resolveHeldSelection({ spaces, selection }, persistedScopeKeys);
  if (held === null) {
    return {
      widensScope: input.widensScope,
      scopedProjectKeys: input.scopedProjectKeys,
      revealProjectKey: null,
      folderGroups: null,
      revealFolderKey: null,
      spaceIsEmpty: false,
    };
  }
  const spaceIsEmpty = isEmptySpaceScope(held.appliedKeys);
  return {
    widensScope: false,
    spaceIsEmpty,
    ...resolveHeldSpaceReveal({
      spaceIsEmpty,
      scopedProjectKeys: input.scopedProjectKeys,
      spaceProjectGroups: input.spaceProjectGroups,
      allProjectGroups: input.allProjectGroups,
      routeProjectKey:
        input.routeThread === undefined
          ? null
          : `${input.routeThread.environmentId}:${input.routeThread.projectId}`,
    }),
  };
}
