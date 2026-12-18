import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { useUiStateStore } from "~/uiStateStore";

import {
  isEmptySpaceScope,
  resolveHeldSpaceReveal,
  spaceMembership,
  type SpaceRow,
  type HeldSpaceReveal,
} from "./sidebarSpaces.logic";
import { useSidebarSpacesStore } from "./sidebarSpacesStore";
import { resolveListedHeldSpace } from "./spaceNarrowing.logic";

export interface SpaceRouteReveal extends HeldSpaceReveal<SidebarProjectSnapshot> {
  readonly revealOpenThread: boolean;
  readonly filtersGroups: boolean;
  readonly acrossProjects: boolean;
  readonly includes: ((row: SpaceRow) => boolean) | null;
  readonly widensScope: boolean;
}

/**
 * Upstream widens the project filter to All, and saves it, when history, a link or the palette
 * opens a thread the filter hides. While a Space is selected, keep the Space and list the open
 * thread in place instead, in its own folder in the folder layout, for as long as it stays open.
 * A narrowed Space lists as its narrowed members, as `useListedScopeKeys` scopes it.
 */
export function useSpaceRouteReveal(input: {
  readonly widensScope: boolean;
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  readonly spaceProjectGroups: ReadonlyArray<SidebarProjectSnapshot>;
  readonly allProjectGroups: ReadonlyArray<SidebarProjectSnapshot>;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly routeThread: Pick<EnvironmentThreadShell, "environmentId" | "projectId"> | undefined;
}): SpaceRouteReveal {
  const persistedScopeKeys = useUiStateStore((store) => store.sidebarProjectScopeKeys);
  const spaces = useSidebarSpacesStore((state) => state.spaces);
  const selection = useSidebarSpacesStore((state) => state.selection);
  const narrowing = useSidebarSpacesStore((state) => state.narrowing);
  const held = resolveListedHeldSpace({ spaces, selection, narrowing }, persistedScopeKeys);
  if (held === null) {
    return {
      includes: null,
      revealOpenThread: true,
      filtersGroups: false,
      acrossProjects: false,
      widensScope: input.widensScope,
      scopedProjectKeys: input.scopedProjectKeys,
      revealProjectKey: null,
      folderGroups: null,
      revealFolderKey: null,
    };
  }
  const projects = isEmptySpaceScope(held.appliedKeys) ? null : input.scopedProjectKeys;
  const { includes, hasGroups, filtersGroups } = spaceMembership(held.space, spaces, projects);
  // Unspaced stays strictly unassigned, even when a claimed thread is open.
  const revealOpenThread = !held.space.rest;
  const reveal = resolveHeldSpaceReveal({
    spaceIsEmpty: projects === null,
    scopedProjectKeys: projects,
    spaceProjectGroups: input.spaceProjectGroups,
    allProjectGroups: input.allProjectGroups,
    routeProjectKey:
      !revealOpenThread || input.routeThread === undefined
        ? null
        : `${input.routeThread.environmentId}:${input.routeThread.projectId}`,
  });
  if (!hasGroups)
    return {
      ...reveal,
      revealOpenThread,
      includes,
      filtersGroups,
      acrossProjects: false,
      widensScope: false,
    };

  // Restrict the partition and folder layout to known member projects, then
  // check individual rows after partitioning to preserve Working return slots.
  const keys = new Set(reveal.scopedProjectKeys);
  for (const thread of input.threads) {
    if (thread.group && includes(thread)) keys.add(`${thread.environmentId}:${thread.projectId}`);
  }
  return {
    ...reveal,
    revealOpenThread,
    includes,
    filtersGroups,
    acrossProjects: true,
    widensScope: false,
    scopedProjectKeys: keys,
    folderGroups: input.allProjectGroups.filter((group) =>
      group.memberProjectRefs.some((ref) => keys.has(`${ref.environmentId}:${ref.projectId}`)),
    ),
  };
}
