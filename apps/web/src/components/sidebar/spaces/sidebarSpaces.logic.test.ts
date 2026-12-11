import { describe, expect, it } from "vite-plus/test";

import {
  ALL_SPACE_ID,
  INITIAL_SWIPE_TRACKER,
  makeSpaceId,
  resolveActiveSpaceId,
  resolveSpaceScopeKeys,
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

  it("a rest Space with nothing left never reads as All", () => {
    expect(resolveSpaceScopeKeys(personal, spaces, ["github.com/acme/app"])).toEqual([
      "space-empty:personal",
    ]);
  });

  it("a listed Space keeps keys whose project has not loaded yet", () => {
    expect(resolveSpaceScopeKeys(work, spaces, [])).toEqual(["github.com/acme/app"]);
  });
});

describe("resolveActiveSpaceId", () => {
  it("derives the Space from the current project scope", () => {
    expect(resolveActiveSpaceId(spaces, [], pickable)).toBe(ALL_SPACE_ID);
    expect(resolveActiveSpaceId(spaces, ["github.com/acme/app"], pickable)).toBe("work");
    expect(
      resolveActiveSpaceId(spaces, ["env-1:/tmp/scratch", "github.com/me/site"], pickable),
    ).toBe("personal");
  });

  it("a hand-picked filter that matches no Space is custom", () => {
    expect(resolveActiveSpaceId(spaces, ["github.com/me/site"], pickable)).toBeNull();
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
