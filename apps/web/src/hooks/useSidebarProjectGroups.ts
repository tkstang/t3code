import { useMessages } from "gt-react";

import { orderItemsByPreferredIds, sortSidebarV2ProjectGroups } from "../components/Sidebar.logic";
import {
  getProjectOrderKey,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { buildSidebarProjectSnapshots } from "../sidebarProjectGrouping";
import { resolveEnvironmentNickname } from "../components/sidebar/spaces/sidebarSpaces.logic";
import { useSidebarSpacesStore } from "../components/sidebar/spaces/sidebarSpacesStore";
import { useEnvironmentIdentities, usePrimaryEnvironmentId } from "../state/environments";
import { useDelegatedUnderParent, useProjects, useQuietThreadShells } from "../state/entities";
import { legacyProjectCwdPreferenceKey, useUiStateStore } from "../uiStateStore";
import { useClientSettings } from "./useSettings";

/**
 * `environmentNicknames`: label environments with their sidebar-only nicknames (custom,
 * tkstang/sidebar-attention). Only the sidebar itself sets it; settings and pickers keep real names.
 */
export function useSidebarProjectGroups(options: { readonly environmentNicknames?: boolean } = {}) {
  // custom: the unsorted snapshots are shared with useSidebarProjectNameOf (tkstang/home-hidden)
  const unsortedGroups = useSidebarProjectSnapshots(options);
  // Activity order lags a running thread's streaming ticks until its next
  // real change; reading every tick re-rendered the whole sidebar with it.
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const sortOrder = useClientSettings((s) => s.sidebarProjectSortOrder);
  return sortSidebarV2ProjectGroups(unsortedGroups, threads, sortOrder, delegatedUnderParent);
}

function useSidebarProjectSnapshots(options: { readonly environmentNicknames?: boolean }) {
  const projects = useProjects();
  const projectOrder = useUiStateStore((store) => store.projectOrder);
  const sortOrder = useClientSettings((s) => s.sidebarProjectSortOrder);
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const environments = useEnvironmentIdentities();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const nicknames = useSidebarSpacesStore((state) => state.environmentNicknames);
  const resolve = useMessages();
  const orderedProjects = orderItemsByPreferredIds({
    items: projects,
    preferredIds: projectOrder,
    getId: getProjectOrderKey,
    getPreferenceIds: (project) => [
      getProjectOrderKey(project),
      legacyProjectCwdPreferenceKey(project.workspaceRoot),
    ],
  });
  const labels = new Map(
    environments.map(
      (environment) =>
        [
          environment.environmentId,
          options.environmentNicknames
            ? resolveEnvironmentNickname(nicknames, environment.environmentId, environment.label)
            : environment.label,
        ] as const,
    ),
  );
  return buildSidebarProjectSnapshots(
    {
      projects: sortOrder === "manual" ? orderedProjects : projects,
      groupScratchProjects: true,
      settings: groupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: (environmentId) => labels.get(environmentId) ?? null,
    },
    resolve,
  );
}

/**
 * Custom (tkstang/home-hidden): a project's name as the sidebar shows it (its group's display
 * name, else its title), which project hide rules test. The sidebar and Home both use it.
 */
export function sidebarProjectNameOf(
  groups: ReadonlyArray<{
    readonly displayName: string;
    readonly memberProjectRefs: ReadonlyArray<{
      readonly environmentId: string;
      readonly projectId: string;
    }>;
  }>,
  projects: ReadonlyArray<{
    readonly environmentId: string;
    readonly id: string;
    readonly title: string;
  }>,
): (thread: { readonly environmentId: string; readonly projectId: string }) => string | null {
  const names = new Map<string, string>();
  for (const project of projects)
    names.set(`${project.environmentId}:${project.id}`, project.title);
  for (const group of groups) {
    for (const ref of group.memberProjectRefs) {
      names.set(`${ref.environmentId}:${ref.projectId}`, group.displayName);
    }
  }
  return (thread) => names.get(`${thread.environmentId}:${thread.projectId}`) ?? null;
}

/** Custom (tkstang/home-hidden): `sidebarProjectNameOf` outside the sidebar, without its sorting. */
export function useSidebarProjectNameOf() {
  const projects = useProjects();
  const groups = useSidebarProjectSnapshots({ environmentNicknames: true });
  return sidebarProjectNameOf(groups, projects);
}
