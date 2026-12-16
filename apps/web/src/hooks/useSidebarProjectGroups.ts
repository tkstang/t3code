import { useMessages } from "gt-react";

import { orderItemsByPreferredIds, sortSidebarProjectGroups } from "../components/Sidebar.logic";
import {
  getProjectOrderKey,
  isSubfolderOfRepositoryGroup,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { buildSidebarProjectSnapshots } from "../sidebarProjectGrouping";
import type { Project } from "../types";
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
  // custom: the unsorted snapshots are shared with useSidebarProjectNamesOf (tkstang/home-hidden)
  const unsortedGroups = useSidebarProjectSnapshots(options);
  // Activity order lags a running thread's streaming ticks until its next
  // real change; reading every tick re-rendered the whole sidebar with it.
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const sortOrder = useClientSettings((s) => s.sidebarProjectSortOrder);
  return sortSidebarProjectGroups(unsortedGroups, threads, sortOrder, delegatedUnderParent);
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
 * Custom (tkstang/home-hidden): the names the sidebar shows a project under, which project hide
 * rules test: its folder's display name (else its title) and, for a subfolder of a repository
 * folder, also its own title, which its thread rows show. The sidebar and Home both use it.
 */
export function sidebarProjectNamesOf(
  groups: ReadonlyArray<{
    readonly projectKey: string;
    readonly displayName: string;
    readonly memberProjectRefs: ReadonlyArray<{
      readonly environmentId: string;
      readonly projectId: string;
    }>;
  }>,
  projects: ReadonlyArray<
    Pick<Project, "environmentId" | "id" | "title" | "repositoryIdentity" | "workspaceRoot">
  >,
): (thread: {
  readonly environmentId: string;
  readonly projectId: string;
}) => ReadonlyArray<string> {
  const byKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project]),
  );
  const names = new Map<string, ReadonlyArray<string>>();
  for (const [key, project] of byKey) names.set(key, [project.title]);
  for (const group of groups) {
    for (const ref of group.memberProjectRefs) {
      const key = `${ref.environmentId}:${ref.projectId}`;
      const project = byKey.get(key);
      names.set(
        key,
        project && isSubfolderOfRepositoryGroup(group.projectKey, project)
          ? [group.displayName, project.title]
          : [group.displayName],
      );
    }
  }
  return (thread) => names.get(`${thread.environmentId}:${thread.projectId}`) ?? [];
}

/** Custom (tkstang/home-hidden): `sidebarProjectNamesOf` outside the sidebar, without its sorting. */
export function useSidebarProjectNamesOf() {
  const projects = useProjects();
  const groups = useSidebarProjectSnapshots({ environmentNicknames: true });
  return sidebarProjectNamesOf(groups, projects);
}
