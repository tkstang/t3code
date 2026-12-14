import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { useUiStateStore } from "~/uiStateStore";
import { DEFAULT_SIDEBAR_SPACES_STATE } from "./sidebarSpaces.logic";
import { threadSpaceActions } from "./SpaceMembershipMenu";
import { useSidebarSpacesStore } from "./sidebarSpacesStore";
import { narrowingAfterStoredChange, type SpaceNarrowing } from "./spaceNarrowing.logic";

const KEYS = ["stoa", "vault"];
const personal = {
  id: "personal",
  name: "Personal",
  projectKeys: KEYS,
  groupIds: ["research"],
};
const work = { id: "work", name: "Work", projectKeys: ["pmc"] };
const narrowed: SpaceNarrowing = {
  spaceId: "personal",
  projectKeys: ["stoa"],
  groupIds: ["research"],
};
const store = () => useSidebarSpacesStore.getState();

beforeEach(() => {
  useSidebarSpacesStore.setState({
    ...DEFAULT_SIDEBAR_SPACES_STATE,
    spaces: [personal, work],
    selection: { spaceId: "personal", appliedKeys: KEYS },
    narrowing: narrowed,
  });
  useUiStateStore.getState().setSidebarProjectScopeKeys(KEYS);
});

afterEach(() => {
  useSidebarSpacesStore.setState({ ...DEFAULT_SIDEBAR_SPACES_STATE, narrowing: null });
  useUiStateStore.getState().setSidebarProjectScopeKeys([]);
});

describe("Space narrowing in the store", () => {
  it("survives a sync of the held Space's keys and ends with another Space or All", () => {
    store().setSelection({ spaceId: "personal", appliedKeys: ["stoa"] });
    expect(store().narrowing).toBe(narrowed);
    store().setSelection({ spaceId: "work", appliedKeys: ["pmc"] });
    expect(store().narrowing).toBeNull();
    store().setNarrowing(narrowed);
    store().setSelection(null);
    expect(store().narrowing).toBeNull();
  });

  it("drops members a membership edit removes", () => {
    store().toggleMember("personal", "groupIds", "research");
    expect(store().narrowing).toEqual({ ...narrowed, groupIds: [] });
    store().updateSpaceKeys("personal", ["vault"]);
    expect(store().narrowing).toBeNull();
  });

  it("keeps the narrowing through the held Space's own key sync", () => {
    // planSpaceSync records the new keys on the selection first, then writes the filter.
    store().setSelection({ spaceId: "personal", appliedKeys: ["stoa", "vault", "metas"] });
    useUiStateStore.getState().setSidebarProjectScopeKeys(["stoa", "vault", "metas"]);
    expect(store().narrowing).toBe(narrowed);
  });

  it("ends when the filter stops holding the Space, so it can't come back", () => {
    // Show all projects (or any filter change) leaves the Space without touching the selection.
    useUiStateStore.getState().setSidebarProjectScopeKeys([]);
    expect(store().narrowing).toBeNull();
    useUiStateStore.getState().setSidebarProjectScopeKeys(KEYS);
    expect(store().narrowing).toBeNull();
  });

  it("follows another window's stored selection", () => {
    const spaces = [personal, work];
    expect(
      narrowingAfterStoredChange(narrowed, {
        spaces,
        selection: { spaceId: "personal", appliedKeys: KEYS },
      }),
    ).toBe(narrowed);
    expect(
      narrowingAfterStoredChange(narrowed, {
        spaces,
        selection: { spaceId: "work", appliedKeys: ["pmc"] },
      }),
    ).toBeNull();
    expect(
      narrowingAfterStoredChange(narrowed, {
        spaces: [{ ...personal, projectKeys: ["vault"] }, work],
        selection: { spaceId: "personal", appliedKeys: ["vault"] },
      }),
    ).toEqual({ ...narrowed, projectKeys: [] });
  });
});

// custom: tkstang/space-threads
describe("the thread row's Add to Space menu", () => {
  it("checks the Spaces that list the thread, on any machine, and toggles one", () => {
    useSidebarSpacesStore.setState({
      spaces: [
        { ...personal, threadKeys: ["env-1:t-1"] },
        work,
        { id: "rest", name: "Unspaced", projectKeys: [], rest: true },
      ],
    });
    const actions = threadSpaceActions("env-2:t-1");
    expect(actions.item?.children?.map(({ id, checked }) => [id, checked])).toEqual([
      ["thread-space:personal", true],
      ["thread-space:work", false],
    ]);
    expect(actions.handle("thread-space:work")).toBe(true);
    expect(store().spaces[1]?.threadKeys).toEqual(["env-2:t-1"]);
    expect(actions.handle("thread-space:personal")).toBe(true);
    expect(store().spaces[0]?.threadKeys).toEqual([]);
    expect(actions.handle("hide-thread")).toBe(false);
  });

  it("is left out when there is no Space to add to", () => {
    useSidebarSpacesStore.setState({
      spaces: [{ id: "rest", name: "Unspaced", projectKeys: [], rest: true }],
    });
    expect(threadSpaceActions("env-1:t-1").item).toBeNull();
  });
});
