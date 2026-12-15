import { useState } from "react";

import { useUiStateStore } from "~/uiStateStore";
import { resolveHeldSelection } from "../../sidebar/spaces/sidebarSpaces.logic";
import { useSidebarSpacesStore } from "../../sidebar/spaces/sidebarSpacesStore";
import { resolvePickerSpaceScope } from "./newThreadPicker.logic";

export interface PickerSpaceScope {
  /** The held Space the picker is scoped to, or null when it lists every project. */
  readonly spaceName: string | null;
  readonly showAll: boolean;
  readonly setShowAll: (showAll: boolean) => void;
  readonly includes: (projectKey: string) => boolean;
}

/**
 * Custom (tkstang/new-thread-picker): the new-thread project picker opens scoped to the held
 * Space's projects. "Show all projects" lasts until the picker closes.
 */
export function useHeldSpacePickerScope(input: {
  readonly pickableKeys: readonly string[];
  readonly activeProjectKey: string;
  readonly open: boolean;
}): PickerSpaceScope {
  const spaces = useSidebarSpacesStore((state) => state.spaces);
  const selection = useSidebarSpacesStore((state) => state.selection);
  const persistedScopeKeys = useUiStateStore((ui) => ui.sidebarProjectScopeKeys);
  const [showAll, setShowAll] = useState(false);
  if (!input.open && showAll) setShowAll(false);
  const scope = input.open
    ? resolvePickerSpaceScope({
        heldSpace: resolveHeldSelection({ spaces, selection }, persistedScopeKeys)?.space ?? null,
        pickableKeys: input.pickableKeys,
        activeProjectKey: input.activeProjectKey,
      })
    : null;
  return {
    spaceName: scope?.spaceName ?? null,
    showAll,
    setShowAll,
    includes: (projectKey) => scope === null || showAll || scope.keys.has(projectKey),
  };
}
