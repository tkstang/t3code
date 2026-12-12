import { resolveOlderSettledScopes } from "@t3tools/client-runtime/state/thread-list";
import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  ALL_SPACE_ID,
  INITIAL_SWIPE_TRACKER,
  makeSpaceId,
  planSpaceSync,
  resolveActiveSpaceId,
  resolveHeldSpaceReveal,
  resolveSpaceScopeKeys,
  spaceSelectionKeys,
  spaceMembership,
  sanitizeSidebarSpacesState,
  stepSpace,
  trackSwipe,
  type SidebarSpace,
  type SwipeTracker,
} from "./sidebarSpaces.logic";

const work: SidebarSpace = { id: "work", name: "Work", projectKeys: ["github.com/acme/app"] };
const personal: SidebarSpace = { id: "personal", name: "Personal", projectKeys: [], rest: true };
const spaces = [work, personal];
const pickable = ["github.com/acme/app", "github.com/me/site", "env-1:/tmp/scratch"];

describe("resolveSpaceScopeKeys", () => {
  it("a rest Space selects every pickable project no other Space lists", () => {
    expect(resolveSpaceScopeKeys(personal, spaces, pickable)).toEqual([
      "github.com/me/site",
      "env-1:/tmp/scratch",
    ]);
  });

  it("a listed Space keeps keys whose project has not loaded yet", () => {
    expect(resolveSpaceScopeKeys(work, spaces, [])).toEqual(["github.com/acme/app"]);
  });
});

describe("spaceSelectionKeys", () => {
  it("a rest Space with every project claimed is an empty Space, not All", () => {
    expect(spaceSelectionKeys(personal, spaces, ["github.com/acme/app"])).toEqual([
      "space-empty:personal",
    ]);
    // And it stays the selected Space.
    const selection = { spaceId: "personal", appliedKeys: ["space-empty:personal"] };
    expect(resolveActiveSpaceId({ spaces, selection }, ["space-empty:personal"])).toBe("personal");
  });
});

describe("resolveActiveSpaceId", () => {
  it("an empty filter is All; a listed Space's exact keys mark it", () => {
    expect(resolveActiveSpaceId({ spaces, selection: null }, [])).toBe(ALL_SPACE_ID);
    expect(resolveActiveSpaceId({ spaces, selection: null }, ["github.com/acme/app"])).toBe("work");
  });

  it("a hand-picked filter that matches no Space is custom", () => {
    expect(resolveActiveSpaceId({ spaces, selection: null }, ["github.com/me/site"])).toBeNull();
  });

  it("the selection holds only while the filter has the keys written for it", () => {
    const selection = { spaceId: "personal", appliedKeys: ["github.com/me/site"] };
    expect(resolveActiveSpaceId({ spaces, selection }, ["github.com/me/site"])).toBe("personal");
    // Changed by hand: Custom, even though a Space was picked before.
    expect(resolveActiveSpaceId({ spaces, selection }, ["env-1:/tmp/scratch"])).toBeNull();
  });

  it("a Space on an unavailable host does not take the label from the selected Space", () => {
    // Both Spaces' projects are on a host that is away: neither resolves to a pickable key.
    const mini: SidebarSpace = { id: "mini", name: "Mini", projectKeys: ["env-mini:/a"] };
    const studio: SidebarSpace = { id: "studio", name: "Studio", projectKeys: ["env-studio:/b"] };
    const selection = { spaceId: "studio", appliedKeys: ["env-studio:/b"] };
    expect(resolveActiveSpaceId({ spaces: [mini, studio], selection }, ["env-studio:/b"])).toBe(
      "studio",
    );
  });
});

describe("planSpaceSync", () => {
  it("a held rest Space picks up a newly connected or created project", () => {
    const selection = {
      spaceId: "personal",
      appliedKeys: ["github.com/me/site", "env-1:/tmp/scratch"],
    };
    const state = { spaces, selection };
    expect(planSpaceSync(state, selection.appliedKeys, pickable)).toBeNull();
    expect(planSpaceSync(state, selection.appliedKeys, [...pickable, "github.com/me/new"])).toEqual(
      ["github.com/me/site", "env-1:/tmp/scratch", "github.com/me/new"],
    );
  });

  it("does nothing once the filter was changed by hand, or before projects load", () => {
    const selection = { spaceId: "personal", appliedKeys: ["github.com/me/site"] };
    expect(planSpaceSync({ spaces, selection }, ["github.com/acme/app"], pickable)).toBeNull();
    expect(planSpaceSync({ spaces, selection }, ["github.com/me/site"], [])).toBeNull();
  });
});

describe("stepSpace", () => {
  it("moves through All then Spaces and stops at either end", () => {
    expect(stepSpace(spaces, ALL_SPACE_ID, 1)).toBe("work");
    expect(stepSpace(spaces, "work", 1)).toBe("personal");
    expect(stepSpace(spaces, "personal", 1)).toBeNull();
    expect(stepSpace(spaces, ALL_SPACE_ID, -1)).toBeNull();
  });

  it("a custom filter steps back to All or forward to the first Space", () => {
    expect(stepSpace(spaces, null, -1)).toBe(ALL_SPACE_ID);
    expect(stepSpace(spaces, null, 1)).toBe("work");
  });
});

describe("sanitizeSidebarSpacesState", () => {
  it("drops a bad entry alone and keeps the rest", () => {
    const state = sanitizeSidebarSpacesState({
      spaces: [
        { id: "work", name: "Work", projectKeys: ["a", "a", 3] },
        { id: "all", name: "Reserved" },
        { id: "work", name: "Duplicate" },
        { name: "No id" },
      ],
      automationFilter: "sideways",
      swipeEnabled: false,
    });
    expect(state.spaces).toEqual([{ id: "work", name: "Work", projectKeys: ["a"] }]);
    expect(state.selection).toBeNull();
    expect(state.automationFilter).toBe("show");
    expect(state.swipeEnabled).toBe(false);
  });
});

describe("makeSpaceId", () => {
  it("slugs the name and avoids taken and reserved ids", () => {
    expect(makeSpaceId("Side Projects!", [])).toBe("side-projects");
    expect(makeSpaceId("Work", spaces)).toBe("work-2");
    expect(makeSpaceId("All", [])).toBe("all-2");
  });
});

describe("trackSwipe", () => {
  const feed = (samples: Array<[number, number, number]>, start = INITIAL_SWIPE_TRACKER) => {
    let tracker: SwipeTracker = start;
    const moves: number[] = [];
    for (const [deltaX, deltaY, timeStamp] of samples) {
      const result = trackSwipe(tracker, { deltaX, deltaY, timeStamp });
      tracker = result.tracker;
      if (result.move !== 0) moves.push(result.move);
    }
    return { tracker, moves };
  };

  it("one gesture with a momentum tail moves exactly once", () => {
    const { moves } = feed([
      [60, 2, 1000],
      [60, 1, 1016],
      [60, 0, 1032], // crosses 140
      [80, 0, 1048], // momentum, locked
      [40, 0, 1064],
      [10, 0, 1200],
    ]);
    expect(moves).toEqual([1]);
  });

  it("re-arms after a quiet gap, and swiping right moves back", () => {
    const { moves } = feed([
      [150, 0, 1000],
      [-150, 0, 1500],
    ]);
    expect(moves).toEqual([1, -1]);
  });

  it("a gesture that starts vertical never becomes a swipe, even if it turns sideways", () => {
    const { moves } = feed([
      [0, 40, 1000],
      [100, 10, 1016],
      [100, 10, 1032],
      [100, 10, 1048],
    ]);
    expect(moves).toEqual([]);
  });

  it("a horizontal gesture keeps counting through a mostly vertical sample", () => {
    const { moves } = feed([
      [80, 0, 1000],
      [10, 30, 1016],
      [70, 0, 1032],
    ]);
    expect(moves).toEqual([1]);
  });

  it("vertical list scrolling never moves, even with some sideways drift", () => {
    const { moves } = feed([
      [30, 80, 1000],
      [40, 90, 1016],
      [50, 120, 1032],
      [60, 100, 1048],
    ]);
    expect(moves).toEqual([]);
  });
});

describe("resolveHeldSpaceReveal", () => {
  const env = EnvironmentId.make("env-1");
  const group = (projectKey: string, projectId: string) => ({
    projectKey,
    memberProjectRefs: [{ environmentId: env, projectId }],
  });
  const app = group("github.com/acme/app", "p-app");
  const site = group("github.com/me/site", "p-site");
  const allGroups = [app, site];

  it("gives an empty Space an empty scope, so older-Settled paging reads nothing", () => {
    // The project filter reads the empty Space's placeholder key as All (null).
    const reveal = resolveHeldSpaceReveal({
      spaceIsEmpty: true,
      scopedProjectKeys: null,
      spaceProjectGroups: [],
      allProjectGroups: allGroups,
      routeProjectKey: null,
    });
    expect(reveal.scopedProjectKeys).toEqual(new Set());
    expect(
      resolveOlderSettledScopes({
        environmentIds: [env],
        scopedProjectKeys: reveal.scopedProjectKeys,
      }),
    ).toEqual([]);
    // No folders either, not every project's.
    expect(reveal.folderGroups).toEqual([]);
  });

  it("an empty Space reads only the open thread's project", () => {
    const reveal = resolveHeldSpaceReveal({
      spaceIsEmpty: true,
      scopedProjectKeys: null,
      spaceProjectGroups: [],
      allProjectGroups: allGroups,
      routeProjectKey: "env-1:p-site",
    });
    expect(reveal.scopedProjectKeys).toEqual(new Set(["env-1:p-site"]));
    expect(reveal.revealProjectKey).toBe("env-1:p-site");
    expect(reveal.folderGroups).toEqual([site]);
  });

  it("adds a revealed thread's project to the scope and to the folders", () => {
    const reveal = resolveHeldSpaceReveal({
      spaceIsEmpty: false,
      scopedProjectKeys: new Set(["env-1:p-app"]),
      spaceProjectGroups: [app],
      allProjectGroups: allGroups,
      routeProjectKey: "env-1:p-site",
    });
    expect(reveal.scopedProjectKeys).toEqual(new Set(["env-1:p-app", "env-1:p-site"]));
    expect(reveal.revealProjectKey).toBe("env-1:p-site");
    expect(reveal.folderGroups).toEqual([app, site]);
    expect(reveal.revealFolderKey).toBe("github.com/me/site");
  });

  it("leaves the sidebar's own scope and folders for a thread inside the Space", () => {
    const scoped = new Set(["env-1:p-app"]);
    const reveal = resolveHeldSpaceReveal({
      spaceIsEmpty: false,
      scopedProjectKeys: scoped,
      spaceProjectGroups: [app],
      allProjectGroups: allGroups,
      routeProjectKey: "env-1:p-app",
    });
    expect(reveal.scopedProjectKeys).toBe(scoped);
    expect(reveal.revealProjectKey).toBeNull();
    expect(reveal.folderGroups).toBeNull();
  });
});

it("keeps group membership across hosts and reload without claiming sibling threads", () => {
  const { spaces: saved } = sanitizeSidebarSpacesState({
    spaces: [{ ...work, groupIds: ["g", "g", null] }, personal],
  });
  const member = { environmentId: "remote", projectId: "vault", group: { id: "g" } };
  const sibling = { ...member, group: null };
  const mixed = spaceMembership(saved[0]!, saved, new Set(["local:app"]));
  expect(mixed.includes(member)).toBe(true);
  expect(mixed.includes({ ...member, environmentId: "local" })).toBe(true);
  expect(mixed.includes(sibling)).toBe(false);
  expect(mixed.includes({ environmentId: "local", projectId: "app" })).toBe(true);
  const rest = spaceMembership(personal, saved, new Set(["remote:vault"]));
  expect(rest.includes(member)).toBe(false);
  expect(rest.includes(sibling)).toBe(true);
  expect(resolveActiveSpaceId({ spaces: saved, selection: null }, work.projectKeys)).toBeNull();
  const only = spaceMembership({ ...saved[0]!, projectKeys: [] }, saved, null);
  expect(only.includes(member)).toBe(true);
  expect(only.includes(sibling)).toBe(false);
});
