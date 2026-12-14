import { useUiStateStore } from "~/uiStateStore";
import { create } from "zustand";

import {
  DEFAULT_SIDEBAR_SPACES_STATE,
  makeSpaceId,
  resolveHeldSelection,
  sanitizeSidebarSpacesState,
  type AutomationFilterMode,
  type SidebarSpace,
  type SidebarSpaceSelection,
  type SidebarSpacesState,
} from "./sidebarSpaces.logic";

/**
 * Device-local, like the project filter it builds on (`t3code:ui-state:v1`). Kept in its own
 * key, not ClientSettings: the official desktop decodes client settings with the upstream
 * schema, which would drop fields a custom frontend adds.
 */
const SIDEBAR_SPACES_STORAGE_KEY = "t3code:custom:sidebar-spaces:v1";

function read(): SidebarSpacesState {
  if (typeof window === "undefined") return DEFAULT_SIDEBAR_SPACES_STATE;
  try {
    const raw = window.localStorage.getItem(SIDEBAR_SPACES_STORAGE_KEY);
    return raw ? sanitizeSidebarSpacesState(JSON.parse(raw)) : DEFAULT_SIDEBAR_SPACES_STATE;
  } catch {
    return DEFAULT_SIDEBAR_SPACES_STATE;
  }
}

function write(state: SidebarSpacesState) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      SIDEBAR_SPACES_STORAGE_KEY,
      JSON.stringify({
        spaces: state.spaces,
        selection: state.selection,
        automationFilter: state.automationFilter,
        hideAgentLaunched: state.hideAgentLaunched,
        swipeEnabled: state.swipeEnabled,
      } satisfies SidebarSpacesState),
    );
  } catch {}
}

interface SidebarSpacesStore extends SidebarSpacesState {
  addSpace: (
    name: string,
    projectKeys: ReadonlyArray<string>,
    groupIds?: readonly string[],
  ) => string | null;
  addUnspaced: () => string;
  toggleMember: (id: string, field: "groupIds" | "projectKeys", key: string) => void;
  updateSpaceKeys: (id: string, projectKeys: ReadonlyArray<string>) => void;
  renameSpace: (id: string, name: string) => void;
  removeSpace: (id: string) => void;
  /** Record the picked Space and the scope keys written for it; null for All or a manual filter. */
  setSelection: (selection: SidebarSpaceSelection | null) => void;
  moveSpace: (id: string, direction: -1 | 1) => void;
  setAutomationFilter: (mode: AutomationFilterMode) => void;
  setHideAgentLaunched: (value: boolean) => void;
  setSwipeEnabled: (value: boolean) => void;
}

export const useSidebarSpacesStore = create<SidebarSpacesStore>((set, get) => ({
  ...read(),
  addSpace: (name, projectKeys, groupIds) => {
    const trimmed = name.trim();
    if (trimmed === "") return null;
    const id = makeSpaceId(trimmed, get().spaces);
    const space: SidebarSpace = {
      id,
      name: trimmed,
      projectKeys: [...projectKeys],
      ...(groupIds?.length ? { groupIds } : {}),
    };
    set((state) => ({ spaces: [...state.spaces, space] }));
    return id;
  },
  addUnspaced: () => {
    const { spaces } = get();
    // Keep an existing "everything else" Space, including its name and position.
    const existing = spaces.find((space) => space.rest);
    if (existing) return existing.id;
    const names = new Set(spaces.map((space) => space.name.toLowerCase()));
    let name = "Unspaced";
    for (let n = 2; names.has(name.toLowerCase()); n++) name = `Unspaced ${n}`;
    const id = makeSpaceId(name, spaces);
    set({ spaces: [{ id, name, projectKeys: [], rest: true }, ...spaces] });
    return id;
  },
  toggleMember: (id, field, key) =>
    set((state) => ({
      spaces: state.spaces.map((space) => {
        if (space.id !== id || space.rest) return space;
        const keys = space[field] ?? [];
        return {
          ...space,
          [field]: keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key],
        };
      }),
    })),
  updateSpaceKeys: (id, projectKeys) =>
    set((state) => ({
      spaces: state.spaces.map((space) =>
        space.id === id ? { ...space, projectKeys: [...projectKeys] } : space,
      ),
    })),
  renameSpace: (id, name) =>
    set((state) => ({
      spaces: state.spaces.map((space) =>
        space.id === id && name.trim() !== "" ? { ...space, name: name.trim() } : space,
      ),
    })),
  removeSpace: (id) => {
    const ui = useUiStateStore.getState();
    if (resolveHeldSelection(get(), ui.sidebarProjectScopeKeys)?.space.id === id) {
      ui.setSidebarProjectScopeKeys([]);
    }
    set((state) => ({
      spaces: state.spaces.filter((s) => s.id !== id),
      selection: state.selection?.spaceId === id ? null : state.selection,
    }));
  },
  setSelection: (selection) => set({ selection }),
  moveSpace: (id, direction) =>
    set((state) => {
      const index = state.spaces.findIndex((space) => space.id === id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= state.spaces.length) return state;
      const spaces = [...state.spaces];
      [spaces[index], spaces[target]] = [spaces[target]!, spaces[index]!];
      return { spaces };
    }),
  setAutomationFilter: (automationFilter) => set({ automationFilter }),
  setHideAgentLaunched: (hideAgentLaunched) => set({ hideAgentLaunched }),
  setSwipeEnabled: (swipeEnabled) => set({ swipeEnabled }),
}));

useSidebarSpacesStore.subscribe((state) => write(state));

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  // Another window (a pop-out) changed Spaces.
  window.addEventListener("storage", (event) => {
    if (event.key === SIDEBAR_SPACES_STORAGE_KEY) useSidebarSpacesStore.setState(read());
  });
}
