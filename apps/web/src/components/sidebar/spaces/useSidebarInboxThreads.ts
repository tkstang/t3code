import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts";

import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";
import { useProjects } from "~/state/entities";
import { useUiStateStore } from "~/uiStateStore";

import {
  describeSidebarFilterRows,
  dimsWhenListed,
  resolveHiddenInboxKeys,
  resolveSpacelessFilteredKeys,
  type SidebarFilterOptions,
  type SidebarFilterThread,
  type SidebarFilterToggles,
} from "./automationThreads.logic";
import { compileHiddenFilters, isAutomationsSpaceHeld } from "./sidebarSpaces.logic";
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
 * The one sidebar hook for the filters (hidden rules, explicit hides, automations, the Automations
 * Space) and a Space's in-place reveal: decides which rows the sections leave out. The rows still
 * reach the partition, so the Working observer and Settled counts see them. Search shows them all.
 */
export function useSidebarInboxThreads(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly isSearching: boolean;
  readonly routeThreadKey: string | null;
  readonly spaceReveal: Pick<SpaceRouteReveal, "includes" | "revealOpenThread">;
  /** The project's display name as the sidebar shows it, which project rules test. */
  readonly projectNameOf: (thread: EnvironmentThreadShell) => string | null;
}) {
  const automationsSpaceEnabled = useSidebarSpacesStore((state) => state.automationsSpaceEnabled);
  const selection = useSidebarSpacesStore((state) => state.selection);
  const persistedScopeKeys = useUiStateStore((state) => state.sidebarProjectScopeKeys);
  const { filters, rows, toggles } = useSidebarFilterRows(input);
  const { showHiddenProjects } = toggles;
  const options: SidebarFilterOptions = {
    automationsOnly: isAutomationsSpaceHeld(
      { selection, automationsSpaceEnabled },
      persistedScopeKeys,
    ),
    ...toggles,
  };
  const listed = rows.filter((row) => !row.archived);
  const identity = (row: SidebarFilterThread) => row;
  // What the filters alone leave out of every Space, for the status strip and the Space badges.
  const filteredKeys = resolveSpacelessFilteredKeys(rows, toggles);
  const filtered = input.isSearching
    ? new Set<string>()
    : resolveHiddenInboxKeys(rows, {
        options,
        routeThreadKey: input.routeThreadKey,
        describe: identity,
      });
  // Checkouts with a row that still lists: the open thread, a thread waiting on the user, or any
  // row of a checkout that is not hidden itself while another checkout of its project is.
  const listedProjects = new Set(
    listed.filter((row) => !filtered.has(row.key)).map((row) => row.projectKey),
  );
  const foldersFiltered = !options.automationsOnly && !showHiddenProjects;
  const result = {
    filteredKeys,
    automationsOnly: options.automationsOnly,
    automationKeys: new Set(rows.filter((row) => row.automation).map((row) => row.key)),
    /** Hidden rows that list anyway, dimmed. */
    dimmedKeys: new Set(
      rows
        .filter((row) => dimsWhenListed(row, options) && !filtered.has(row.key))
        .map((row) => row.key),
    ),
    hiddenThreadCount: listed.filter((row) => row.hiddenThread).length,
    automationCount: listed.filter((row) => row.automation).length,
    projectHidden: filters.projectHidden,
    /** Folder layout: a hidden project keeps its folder only while one of its rows still lists. */
    keepsProjectFolder: (group: {
      readonly displayName: string;
      readonly memberProjectRefs: ReadonlyArray<{
        readonly environmentId: string;
        readonly projectId: string;
      }>;
    }) => {
      if (!foldersFiltered) return true;
      const keys = group.memberProjectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`);
      return (
        !filters.projectHidden({ keys, name: group.displayName }) ||
        keys.some((key) => listedProjects.has(key))
      );
    },
  };
  const { includes } = input.spaceReveal;
  if (!includes) {
    return {
      ...result,
      hiding:
        filtered.size === 0
          ? null
          : ({ hiddenKeys: filtered, automationKeys: filtered } satisfies SidebarInboxHiding),
    };
  }
  // An empty Space lists nothing; a revealed out-of-Space thread lists alone.
  const hiddenKeys = new Set(filtered);
  const counted = new Set(filtered);
  for (const thread of input.threads) {
    const key = threadKey(thread);
    if (input.spaceReveal.revealOpenThread && !input.isSearching && key === input.routeThreadKey)
      continue;
    if (!includes(thread)) {
      counted.delete(key);
      hiddenKeys.add(key);
    }
  }
  return {
    ...result,
    hiding: { hiddenKeys, automationKeys: counted } satisfies SidebarInboxHiding,
  };
}

/** The compiled hidden rules and Filters toggles, and every thread described for them. */
function useSidebarFilterRows(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projectNameOf: (thread: EnvironmentThreadShell) => string | null;
}) {
  const hiddenRules = useSidebarSpacesStore((state) => state.hiddenRules);
  const hiddenProjectKeys = useSidebarSpacesStore((state) => state.hiddenProjectKeys);
  const hiddenThreadKeys = useSidebarSpacesStore((state) => state.hiddenThreadKeys);
  const showHiddenProjects = useSidebarSpacesStore((state) => state.showHiddenProjects);
  const showHiddenThreads = useSidebarSpacesStore((state) => state.showHiddenThreads);
  const showAutomations = useSidebarSpacesStore((state) => state.showAutomations);
  const rowEnvironmentIds = [
    ...new Set(input.threads.map((thread) => thread.environmentId)),
  ].toSorted() as EnvironmentId[];
  const automationKeys = useAutomationThreadKeys({ rowEnvironmentIds });
  const filters = compileHiddenFilters({ hiddenRules, hiddenProjectKeys, hiddenThreadKeys });
  const rows = describeSidebarFilterRows(input.threads, {
    classify: filters.classify,
    automationKeys,
    projectNameOf: input.projectNameOf,
  });
  const toggles: SidebarFilterToggles = { showHiddenProjects, showHiddenThreads, showAutomations };
  return { filters, rows, toggles };
}

/**
 * Custom (tkstang/home-hidden): the threads the sidebar's Filters leave out of every Space, for
 * Home. Projects are named as the sidebar names them, since project rules test that name.
 */
export function useSidebarFilteredThreadKeys(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlySet<string> {
  const projects = useProjects();
  const projectGroups = useSidebarProjectGroups({ environmentNicknames: true });
  const displayNameByKey = new Map<string, string>(
    projectGroups.flatMap((group) =>
      group.memberProjectRefs.map(
        (project) => [`${project.environmentId}:${project.projectId}`, group.displayName] as const,
      ),
    ),
  );
  const titleByKey = new Map<string, string>(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project.title] as const),
  );
  const { rows, toggles } = useSidebarFilterRows({
    threads,
    projectNameOf: (thread) => {
      const key = `${thread.environmentId}:${thread.projectId}`;
      return displayNameByKey.get(key) ?? titleByKey.get(key) ?? null;
    },
  });
  return resolveSpacelessFilteredKeys(rows, toggles);
}
