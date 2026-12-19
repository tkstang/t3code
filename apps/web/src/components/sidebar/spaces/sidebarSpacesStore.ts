import { randomUUID } from "~/lib/utils";
import { useUiStateStore } from "~/uiStateStore";
import { create } from "zustand";

import {
  AUTOMATIONS_SPACE_ID,
  DEFAULT_SIDEBAR_SPACES_STATE,
  makeSpaceId,
  resolveHeldSelection,
  toggleThreadKey,
  sanitizeSidebarSpacesState,
  type HiddenRule,
  type SidebarSpace,
  type SidebarSpaceSelection,
  type SidebarSpacesState,
} from "./sidebarSpaces.logic";
import {
  narrowingAfterStoredChange,
  pruneSpaceNarrowing,
  retainHeldNarrowing,
  type SpaceNarrowing,
} from "./spaceNarrowing.logic";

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
        swipeEnabled: state.swipeEnabled,
        environmentNicknames: state.environmentNicknames,
        hiddenRules: state.hiddenRules,
        hiddenProjectKeys: state.hiddenProjectKeys,
        hiddenThreadKeys: state.hiddenThreadKeys,
        showHiddenThreads: state.showHiddenThreads,
        showHiddenProjects: state.showHiddenProjects,
        showAutomations: state.showAutomations,
        needsInputEverySpace: state.needsInputEverySpace,
        workingEverySpace: state.workingEverySpace,
        automationsSpaceEnabled: state.automationsSpaceEnabled,
      } satisfies SidebarSpacesState),
    );
  } catch {}
}

export type SidebarFilterKey =
  | "showHiddenThreads"
  | "showHiddenProjects"
  | "showAutomations"
  | "needsInputEverySpace"
  | "workingEverySpace";

interface SidebarSpacesStore extends SidebarSpacesState {
  addSpace: (
    name: string,
    projectKeys: ReadonlyArray<string>,
    groupIds?: readonly string[],
  ) => string | null;
  addUnspaced: () => string;
  toggleMember: (id: string, field: "groupIds" | "projectKeys" | "threadKeys", key: string) => void;
  updateSpaceKeys: (id: string, projectKeys: ReadonlyArray<string>) => void;
  renameSpace: (id: string, name: string) => void;
  removeSpace: (id: string) => void;
  /** Record the picked Space and the scope keys written for it; null for All or a manual filter. */
  setSelection: (selection: SidebarSpaceSelection | null) => void;
  moveSpace: (id: string, direction: -1 | 1) => void;
  setSwipeEnabled: (value: boolean) => void;
  setFilter: (filter: SidebarFilterKey, value: boolean) => void;
  setAutomationsSpaceEnabled: (value: boolean) => void;
  /** Adds an enabled rule and returns its id. */
  addHiddenRule: (rule?: Partial<Omit<HiddenRule, "id">>) => string;
  updateHiddenRule: (id: string, patch: Partial<Omit<HiddenRule, "id">>) => void;
  removeHiddenRule: (id: string) => void;
  /** Hide or unhide a project's member checkouts (`${environmentId}:${projectId}`). */
  setProjectsHidden: (projectKeys: ReadonlyArray<string>, hidden: boolean) => void;
  setThreadHidden: (threadKey: string, hidden: boolean) => void;
  /** Not persisted: the rule Settings scrolls to and edits first, such as one made from the sidebar. */
  focusedRuleId: string | null;
  setFocusedRuleId: (id: string | null) => void;
  /** A blank nickname removes the entry, so the sidebar shows the real name again. */
  setEnvironmentNickname: (environmentId: string, nickname: string) => void;
  /**
   * Not persisted, and per window: the members of the held Space the sidebar is narrowed to from
   * the split header dropdown. Picking a Space (even the same one) or leaving it clears it.
   */
  narrowing: SpaceNarrowing | null;
  setNarrowing: (narrowing: SpaceNarrowing | null) => void;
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
    set((state) => {
      const spaces = state.spaces.map((space) => {
        if (space.id !== id || space.rest) return space;
        const keys = space[field] ?? [];
        return {
          ...space,
          [field]:
            field === "threadKeys"
              ? toggleThreadKey(keys, key)
              : keys.includes(key)
                ? keys.filter((k) => k !== key)
                : [...keys, key],
        };
      });
      // A member taken out of the Space leaves the narrowing too, so re-adding it doesn't narrow.
      return { spaces, narrowing: pruneSpaceNarrowing(state.narrowing, spaces) };
    }),
  updateSpaceKeys: (id, projectKeys) =>
    set((state) => {
      const spaces = state.spaces.map((space) =>
        space.id === id ? { ...space, projectKeys: [...projectKeys] } : space,
      );
      return { spaces, narrowing: pruneSpaceNarrowing(state.narrowing, spaces) };
    }),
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
      narrowing: state.narrowing?.spaceId === id ? null : state.narrowing,
    }));
  },
  // A sync of the held Space's keys keeps its narrowing; a different Space (or none) drops it.
  setSelection: (selection) =>
    set((state) => ({
      selection,
      narrowing: selection?.spaceId === state.narrowing?.spaceId ? state.narrowing : null,
    })),
  moveSpace: (id, direction) =>
    set((state) => {
      const index = state.spaces.findIndex((space) => space.id === id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= state.spaces.length) return state;
      const spaces = [...state.spaces];
      [spaces[index], spaces[target]] = [spaces[target]!, spaces[index]!];
      return { spaces };
    }),
  setSwipeEnabled: (swipeEnabled) => set({ swipeEnabled }),
  setFilter: (filter, value) => set({ [filter]: value }),
  setAutomationsSpaceEnabled: (automationsSpaceEnabled) =>
    set((state) => ({
      automationsSpaceEnabled,
      // Switching the Space off also leaves it, so switching it back on does not reselect it.
      selection:
        !automationsSpaceEnabled && state.selection?.spaceId === AUTOMATIONS_SPACE_ID
          ? null
          : state.selection,
    })),
  addHiddenRule: (rule) => {
    const id = randomUUID();
    set((state) => ({
      hiddenRules: [
        ...state.hiddenRules,
        {
          target: "thread",
          pattern: "",
          caseSensitive: false,
          enabled: true,
          action: "hide",
          ...rule,
          id,
        },
      ],
    }));
    return id;
  },
  updateHiddenRule: (id, patch) =>
    set((state) => ({
      hiddenRules: state.hiddenRules.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)),
    })),
  removeHiddenRule: (id) =>
    set((state) => ({ hiddenRules: state.hiddenRules.filter((rule) => rule.id !== id) })),
  setProjectsHidden: (projectKeys, hidden) =>
    set((state) => ({
      hiddenProjectKeys: hidden
        ? [...new Set([...state.hiddenProjectKeys, ...projectKeys])]
        : state.hiddenProjectKeys.filter((key) => !projectKeys.includes(key)),
    })),
  setThreadHidden: (threadKey, hidden) =>
    set((state) => ({
      hiddenThreadKeys: hidden
        ? [...new Set([...state.hiddenThreadKeys, threadKey])]
        : state.hiddenThreadKeys.filter((key) => key !== threadKey),
    })),
  focusedRuleId: null,
  setFocusedRuleId: (focusedRuleId) => set({ focusedRuleId }),
  narrowing: null,
  setNarrowing: (narrowing) => set({ narrowing }),
  setEnvironmentNickname: (environmentId, nickname) =>
    set((state) => {
      const rest = Object.fromEntries(
        Object.entries(state.environmentNicknames).filter(([id]) => id !== environmentId),
      );
      const trimmed = nickname.trim();
      return {
        environmentNicknames: trimmed === "" ? rest : { ...rest, [environmentId]: trimmed },
      };
    }),
}));

useSidebarSpacesStore.subscribe((state) => write(state));

// Leaving the held Space by any path (Show all projects, a filter change, another window) ends
// its narrowing. Checked on filter writes only: a held Space's sync records the new keys first.
useUiStateStore.subscribe((ui, previous) => {
  if (ui.sidebarProjectScopeKeys === previous.sidebarProjectScopeKeys) return;
  const state = useSidebarSpacesStore.getState();
  const narrowing = retainHeldNarrowing(state, ui.sidebarProjectScopeKeys);
  if (narrowing !== state.narrowing) useSidebarSpacesStore.setState({ narrowing });
});

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  // Another window (a pop-out) changed Spaces.
  window.addEventListener("storage", (event) => {
    if (event.key !== SIDEBAR_SPACES_STORAGE_KEY) return;
    const next = read();
    useSidebarSpacesStore.setState((state) => ({
      ...next,
      narrowing: narrowingAfterStoredChange(state.narrowing, next),
    }));
  });
}
