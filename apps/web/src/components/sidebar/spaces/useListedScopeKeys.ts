import { useSidebarSpacesStore } from "./sidebarSpacesStore";
import { resolveListedScopeKeys } from "./spaceNarrowing.logic";

/**
 * The project filter keys the sidebar lists from: a narrowed Space's members, else the stored
 * keys unchanged. Narrowing never writes the stored filter, so the Space stays held.
 */
export function useListedScopeKeys(persistedScopeKeys: ReadonlyArray<string>) {
  const spaces = useSidebarSpacesStore((state) => state.spaces);
  const selection = useSidebarSpacesStore((state) => state.selection);
  const narrowing = useSidebarSpacesStore((state) => state.narrowing);
  return resolveListedScopeKeys({ spaces, selection, narrowing }, persistedScopeKeys);
}
