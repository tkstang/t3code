import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts";

import { useUiStateStore } from "~/uiStateStore";

import {
  automationThreadNeedsUser,
  dimsWhenListed,
  resolveHiddenInboxKeys,
  type SidebarFilterOptions,
  type SidebarFilterThread,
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
  const hiddenRules = useSidebarSpacesStore((state) => state.hiddenRules);
  const hiddenProjectKeys = useSidebarSpacesStore((state) => state.hiddenProjectKeys);
  const hiddenThreadKeys = useSidebarSpacesStore((state) => state.hiddenThreadKeys);
  const showHiddenProjects = useSidebarSpacesStore((state) => state.showHiddenProjects);
  const showHiddenThreads = useSidebarSpacesStore((state) => state.showHiddenThreads);
  const showAutomations = useSidebarSpacesStore((state) => state.showAutomations);
  const automationsSpaceEnabled = useSidebarSpacesStore((state) => state.automationsSpaceEnabled);
  const selection = useSidebarSpacesStore((state) => state.selection);
  const persistedScopeKeys = useUiStateStore((state) => state.sidebarProjectScopeKeys);
  const rowEnvironmentIds = [
    ...new Set(input.threads.map((thread) => thread.environmentId)),
  ].toSorted() as EnvironmentId[];
  const classifiedKeys = useAutomationThreadKeys({ rowEnvironmentIds });
  const filters = compileHiddenFilters({ hiddenRules, hiddenProjectKeys, hiddenThreadKeys });
  const options: SidebarFilterOptions = {
    automationsOnly: isAutomationsSpaceHeld(
      { selection, automationsSpaceEnabled },
      persistedScopeKeys,
    ),
    showHiddenProjects,
    showHiddenThreads,
    showAutomations,
  };
  type Row = SidebarFilterThread & { readonly archived: boolean; readonly projectKey: string };
  const rows = input.threads.map((thread): Row => {
    const key = threadKey(thread);
    const projectKey = `${thread.environmentId}:${thread.projectId}`;
    const classified = filters.classify({
      key,
      projectKey,
      projectName: input.projectNameOf(thread),
      title: thread.title,
    });
    return {
      ...classified,
      key,
      pinnedAt: thread.pinnedAt,
      needsUser: automationThreadNeedsUser(thread),
      automation: classified.automation || classifiedKeys.has(key),
      archived: thread.archivedAt !== null,
      projectKey,
    };
  });
  const listed = rows.filter((row) => !row.archived);
  const identity = (row: SidebarFilterThread) => row;
  // What the filters alone leave out of every Space, for the status strip and the Space badges.
  const filteredKeys = resolveHiddenInboxKeys(rows, {
    options: { ...options, automationsOnly: false },
    routeThreadKey: null,
    describe: identity,
  });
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
