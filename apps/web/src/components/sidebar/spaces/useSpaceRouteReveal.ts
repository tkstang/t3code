import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { useUiStateStore } from "~/uiStateStore";

import {
  isEmptySpaceScope,
  resolveHeldSpaceReveal,
  resolveRowMemberScope,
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
 * Keep the held Space where upstream widens the filter to All for a hidden open thread; the
 * sidebar lists that thread on its own (`resolveSpaceVisitor`). A narrowed Space lists as its
 * narrowed members, as `useListedScopeKeys` scopes it.
 */
export function useSpaceRouteReveal(input: {
  readonly widensScope: boolean;
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  readonly spaceProjectGroups: ReadonlyArray<SidebarProjectSnapshot>;
  readonly allProjectGroups: ReadonlyArray<SidebarProjectSnapshot>;
  readonly threads: readonly EnvironmentThreadShell[];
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
  const { includes, hasRowMembers, filtersGroups } = spaceMembership(held.space, spaces, projects);
  // Unspaced stays strictly unassigned, even when a claimed thread is open.
  const revealOpenThread = !held.space.rest;
  // The open thread lists on its own (`resolveSpaceVisitor`), so it adds no project or folder.
  const reveal = resolveHeldSpaceReveal({
    spaceIsEmpty: projects === null,
    scopedProjectKeys: projects,
    spaceProjectGroups: input.spaceProjectGroups,
    allProjectGroups: input.allProjectGroups,
    routeProjectKey: null,
  });
  const base = { ...reveal, revealOpenThread, includes, filtersGroups, widensScope: false };
  if (!hasRowMembers) return { ...base, acrossProjects: false };
  // Restrict the partition and folder layout to known member projects, then
  // check individual rows after partitioning to preserve Working return slots.
  return {
    ...base,
    acrossProjects: true,
    ...resolveRowMemberScope({
      scopedProjectKeys: reveal.scopedProjectKeys,
      threads: input.threads,
      includes,
      allProjectGroups: input.allProjectGroups,
    }),
  };
}
