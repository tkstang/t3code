/* oxlint-disable t3code/no-untranslated-copy -- personal English-only customization */
import { useState } from "react";

import { useSidebarSpaceScope } from "../sidebarHost";
import { useSidebarSpacesStore } from "./sidebarSpacesStore";
import {
  resolveListedHeldSpace,
  resolveListedScopeKeys,
  threadGroupChoices,
  type SpaceScopeChoice,
} from "./spaceNarrowing.logic";

/**
 * The project filter keys the sidebar lists from: a narrowed Space's members, else the stored
 * keys unchanged. Narrowing never writes the stored filter, so the Space stays held.
 */
export function useListedScopeKeys(persistedScopeKeys: ReadonlyArray<string>) {
  const spaces = useSidebarSpacesStore((state) => state.spaces);
  // custom: a Space window's sidebar lists its fixed Space (tkstang/space-window)
  const { selection, narrowing } = useSidebarSpaceScope();
  return resolveListedScopeKeys({ spaces, selection, narrowing }, persistedScopeKeys);
}

/**
 * The held Space while it is narrowed, for the empty list's button: it lists the whole Space
 * again instead of leaving it for All. Null while nothing is narrowed.
 */
export function useNarrowedSpace(persistedScopeKeys: ReadonlyArray<string>) {
  const spaces = useSidebarSpacesStore((state) => state.spaces);
  // custom: a Space window's sidebar lists its fixed Space (tkstang/space-window)
  const { selection, narrowing } = useSidebarSpaceScope();
  const listed = resolveListedHeldSpace({ spaces, selection, narrowing }, persistedScopeKeys);
  if (listed?.narrowing == null) return null;
  const name = spaces.find((space) => space.id === listed.space.id)?.name ?? listed.space.name;
  return {
    showAllLabel: `Show all of ${name}`,
    clear: () => useSidebarSpacesStore.getState().setNarrowing(null),
  };
}

/**
 * Thread groups for the header dropdown. The array stays the same while their ids and names do,
 * so streamed thread changes don't re-render the dropdown.
 */
export function useSpaceGroupChoices(
  threads: Parameters<typeof threadGroupChoices>[0],
): ReadonlyArray<SpaceScopeChoice> {
  const choices = threadGroupChoices(threads);
  const signature = JSON.stringify(choices);
  const [cached, setCached] = useState({ signature, choices });
  if (cached.signature === signature) return cached.choices;
  setCached({ signature, choices });
  return choices;
}
