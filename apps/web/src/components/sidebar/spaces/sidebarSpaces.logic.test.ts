import { resolveOlderSettledScopes } from "@t3tools/client-runtime/state/thread-list";
import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  appendEverySpaceRows,
  ALL_SPACE_ID,
  AUTOMATIONS_SPACE_ID,
  compileHiddenFilters,
  compileHiddenRule,
  countSpaceNeedsInput,
  escapeRegExp,
  INITIAL_SWIPE_TRACKER,
  isHeldSpaceEmpty,
  makeSpaceId,
  planSpaceSync,
  resolveActiveSpaceId,
  resolveEnvironmentNickname,
  resolveFixedSpaceScope,
  resolveHeldSelection,
  resolveHeldSpaceReveal,
  resolveRowMemberScope,
  resolveSpaceVisitor,
  resolveSpaceScopeKeys,
  spaceSelectionKeys,
  spaceListsThread,
  spaceMembership,
  sanitizeSidebarSpacesState,
  stepSpace,
  toggleThreadKey,
  trackSwipe,
  type HiddenFilterSubject,
  type HiddenRule,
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

  it("Automations comes last when it is on", () => {
    expect(stepSpace(spaces, "personal", 1, true)).toBe(AUTOMATIONS_SPACE_ID);
    expect(stepSpace(spaces, AUTOMATIONS_SPACE_ID, -1, true)).toBe("personal");
    expect(stepSpace(spaces, AUTOMATIONS_SPACE_ID, 1, true)).toBeNull();
    const selection = { spaceId: AUTOMATIONS_SPACE_ID, appliedKeys: [] };
    expect(resolveActiveSpaceId({ spaces, selection }, [])).toBe(AUTOMATIONS_SPACE_ID);
    // Off, or with a project filter picked by hand, it is no longer the active pill.
    expect(resolveActiveSpaceId({ spaces, selection, automationsSpaceEnabled: false }, [])).toBe(
      ALL_SPACE_ID,
    );
    expect(resolveActiveSpaceId({ spaces, selection }, ["github.com/me/site"])).toBeNull();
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
    expect(state.showAutomations).toBe(false);
    expect(state.swipeEnabled).toBe(false);
  });

  it("migrates the old automation filter and keeps a valid rule set", () => {
    expect(sanitizeSidebarSpacesState({ automationFilter: "show" }).showAutomations).toBe(true);
    expect(sanitizeSidebarSpacesState({ automationFilter: "hide" }).showAutomations).toBe(false);
    expect(sanitizeSidebarSpacesState({ automationFilter: "only" }).showAutomations).toBe(false);
    expect(
      sanitizeSidebarSpacesState({ automationFilter: "show", showAutomations: false })
        .showAutomations,
    ).toBe(false);
    const state = sanitizeSidebarSpacesState({
      hiddenRules: [
        { id: "a", pattern: "^\\[FP", target: "project" },
        { id: "a", pattern: "duplicate" },
        { id: "b" },
        { id: "c", pattern: "x", action: "automation", enabled: false, caseSensitive: true },
      ],
      selection: { spaceId: AUTOMATIONS_SPACE_ID, appliedKeys: [] },
    });
    expect(state.hiddenRules).toEqual([
      {
        id: "a",
        target: "project",
        pattern: "^\\[FP",
        caseSensitive: false,
        enabled: true,
        action: "hide",
      },
      {
        id: "c",
        target: "thread",
        pattern: "x",
        caseSensitive: true,
        enabled: false,
        action: "automation",
      },
    ]);
    expect(state.selection?.spaceId).toBe(AUTOMATIONS_SPACE_ID);
    expect(state.automationsSpaceEnabled).toBe(true);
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

describe("threads listed directly in a Space", () => {
  const vault = { environmentId: "env-1", projectId: "vault" };
  const listed = { ...vault, id: "t-1" };
  const personalSpace: SidebarSpace = {
    id: "personal",
    name: "Personal",
    projectKeys: [],
    threadKeys: ["env-1:t-1"],
  };
  const unspaced: SidebarSpace = { id: "rest", name: "Unspaced", projectKeys: [], rest: true };
  const saved = [work, personalSpace, unspaced];

  it("loads saved Spaces without threadKeys as before, and sanitizes stored ones", () => {
    const old = sanitizeSidebarSpacesState({
      spaces: [{ id: "work", name: "Work", projectKeys: ["a"], groupIds: ["g"] }],
    });
    expect(old.spaces).toEqual([{ id: "work", name: "Work", projectKeys: ["a"], groupIds: ["g"] }]);
    const stored = sanitizeSidebarSpacesState({
      spaces: [
        { id: "personal", name: "Personal", projectKeys: [], threadKeys: ["e:t", "e:t", 4, ""] },
        { id: "rest", name: "Unspaced", projectKeys: [], rest: true, threadKeys: ["e:t"] },
        { id: "bad", name: "Bad", projectKeys: [], threadKeys: "e:t" },
      ],
    });
    expect(stored.spaces).toEqual([
      { id: "personal", name: "Personal", projectKeys: [], threadKeys: ["e:t"] },
      { id: "rest", name: "Unspaced", projectKeys: [], rest: true },
      { id: "bad", name: "Bad", projectKeys: [] },
    ]);
  });

  it("lists the thread itself, its draft, and nothing else from its project", () => {
    const membership = spaceMembership(personalSpace, saved, null);
    expect(membership.includes(listed)).toBe(true);
    expect(membership.includes({ ...vault, threadId: "t-1" })).toBe(true);
    expect(membership.includes({ ...vault, id: "t-2" })).toBe(false);
    expect(membership.includes(vault)).toBe(false);
    expect(membership.hasRowMembers).toBe(true);
    expect(membership.filtersGroups).toBe(true);
  });

  it("matches by thread id, so the thread stays listed after its machine changes", () => {
    const moved = { environmentId: "env-2", projectId: "vault", id: "t-1" };
    expect(spaceMembership(personalSpace, saved, null).includes(moved)).toBe(true);
    expect(
      spaceMembership(personalSpace, saved, null).includes({ ...moved, threadId: "t-1" }),
    ).toBe(true);
    expect(spaceMembership(unspaced, saved, new Set(["env-2:vault"])).includes(moved)).toBe(false);
    expect(spaceListsThread(personalSpace, "env-2:t-1")).toBe(true);
    expect(spaceListsThread(personalSpace, "env-2:t-2")).toBe(false);
  });

  it("toggles by thread id: a key stored under another machine counts as a member", () => {
    expect(toggleThreadKey(["env-1:t-1"], "env-2:t-1")).toEqual([]);
    expect(toggleThreadKey(["env-1:t-1"], "env-1:t-2")).toEqual(["env-1:t-1", "env-1:t-2"]);
    expect(toggleThreadKey([], "env-1:t-1")).toEqual(["env-1:t-1"]);
  });

  it("adds to a Space's projects and groups", () => {
    const mixed: SidebarSpace = { ...work, groupIds: ["g"], threadKeys: ["env-1:t-1"] };
    const membership = spaceMembership(mixed, [mixed], new Set(["env-1:app"]));
    expect(membership.includes({ environmentId: "env-1", projectId: "app", id: "x" })).toBe(true);
    expect(membership.includes({ ...vault, id: "y", group: { id: "g" } })).toBe(true);
    expect(membership.includes(listed)).toBe(true);
    expect(membership.includes({ ...vault, id: "z" })).toBe(false);
  });

  it("keeps the thread out of Unspaced while any Space lists it", () => {
    const rest = spaceMembership(unspaced, saved, new Set(["env-1:vault"]));
    expect(rest.includes(listed)).toBe(false);
    expect(rest.includes({ ...vault, id: "t-2" })).toBe(true);
    expect(rest.filtersGroups).toBe(true);
    expect(rest.hasRowMembers).toBe(false);
    const unlisted = spaceMembership(unspaced, [work, unspaced], new Set(["env-1:vault"]));
    expect(unlisted.includes(listed)).toBe(true);
    expect(unlisted.filtersGroups).toBe(false);
  });

  it("counts a waiting thread in the Space that lists it, not in Unspaced", () => {
    const counts = countSpaceNeedsInput({
      spaces: saved,
      pickableKeys: ["github.com/acme/app", "vault"],
      memberProjectKeys: (key) => (key === "vault" ? ["env-1:vault"] : ["env-1:app"]),
      threads: [
        { ...listed, key: "env-1:t-1" },
        { ...vault, id: "t-2", key: "env-1:t-2" },
      ],
      hiddenKeys: new Set(),
    });
    expect([...counts]).toEqual([
      ["work", 0],
      ["personal", 1],
      ["rest", 1],
    ]);
  });

  it("widens the held Space's scope and folders to the listed thread's project", () => {
    const env = EnvironmentId.make("env-1");
    const folder = (projectKey: string, projectId: string) => ({
      projectKey,
      memberProjectRefs: [{ environmentId: env, projectId }],
    });
    const app = folder("github.com/acme/app", "app");
    const vaultFolder = folder("vault", "vault");
    const other = folder("other", "other");
    const { includes } = spaceMembership(personalSpace, saved, null);
    const scope = resolveRowMemberScope({
      scopedProjectKeys: new Set(),
      threads: [listed, { ...vault, id: "t-2" }, { environmentId: "env-1", projectId: "other" }],
      includes,
      allProjectGroups: [app, vaultFolder, other],
    });
    expect(scope.scopedProjectKeys).toEqual(new Set(["env-1:vault"]));
    expect(scope.folderGroups).toEqual([vaultFolder]);
  });

  it("an archived member widens nothing, so it never leaves an empty folder", () => {
    const env = EnvironmentId.make("env-1");
    const vaultFolder = {
      projectKey: "vault",
      memberProjectRefs: [{ environmentId: env, projectId: "vault" }],
    };
    const { includes } = spaceMembership(personalSpace, saved, null);
    const scope = resolveRowMemberScope({
      scopedProjectKeys: new Set(),
      threads: [{ ...listed, archivedAt: "2026-12-14T00:00:00.000Z" }],
      includes,
      allProjectGroups: [vaultFolder],
    });
    expect(scope.scopedProjectKeys).toEqual(new Set());
    expect(scope.folderGroups).toEqual([]);
  });

  it("a Space holding only threads is not the empty Space", () => {
    const placeholder = spaceSelectionKeys(personalSpace, saved, []);
    expect(isHeldSpaceEmpty({ space: personalSpace, appliedKeys: placeholder })).toBe(false);
    const bare: SidebarSpace = { id: "bare", name: "Bare", projectKeys: [] };
    expect(
      isHeldSpaceEmpty({ space: bare, appliedKeys: spaceSelectionKeys(bare, [bare], []) }),
    ).toBe(true);
    expect(isHeldSpaceEmpty(null)).toBe(false);
  });

  it("a Space with listed threads is not the Space for a plain project filter", () => {
    const withThread: SidebarSpace = { ...work, threadKeys: ["env-1:t-1"] };
    expect(
      resolveActiveSpaceId({ spaces: [withThread], selection: null }, work.projectKeys),
    ).toBeNull();
  });
});

describe("resolveSpaceVisitor", () => {
  const space: SidebarSpace = { id: "work", name: "Work", projectKeys: [], groupIds: ["g"] };
  const { includes } = spaceMembership(space, [space], new Set(["env-1:work"]));
  const outside = { environmentId: "env-1", projectId: "home", id: "t-out", group: { id: "h" } };
  const inside = { environmentId: "env-1", projectId: "work", id: "t-in" };
  const base = { includes, revealOpenThread: true, isSearching: false };

  it("lists an open thread the held Space leaves out, whatever group it is in", () => {
    expect(resolveSpaceVisitor({ ...base, routeThread: outside })).toBe(outside);
  });

  it("lists none for a thread the Space includes, or with no thread open", () => {
    expect(resolveSpaceVisitor({ ...base, routeThread: inside })).toBeUndefined();
    expect(resolveSpaceVisitor({ ...base, routeThread: undefined })).toBeUndefined();
  });

  it("lists none without a held Space, in Unspaced, or while searching", () => {
    expect(resolveSpaceVisitor({ ...base, includes: null, routeThread: outside })).toBeUndefined();
    expect(
      resolveSpaceVisitor({ ...base, revealOpenThread: false, routeThread: outside }),
    ).toBeUndefined();
    expect(
      resolveSpaceVisitor({ ...base, isSearching: true, routeThread: outside }),
    ).toBeUndefined();
  });
});

describe("environment nicknames", () => {
  it("a blank nickname keeps the real label; a stored one is trimmed", () => {
    const { environmentNicknames } = sanitizeSidebarSpacesState({
      environmentNicknames: { a: "  Studio  ", b: "   ", c: 3 },
    });
    expect(environmentNicknames).toEqual({ a: "Studio" });
    expect(resolveEnvironmentNickname(environmentNicknames, "a", "tstang-studio")).toBe("Studio");
    expect(resolveEnvironmentNickname(environmentNicknames, "b", "laptop")).toBe("laptop");
    expect(resolveEnvironmentNickname({ b: " " }, "b", "laptop")).toBe("laptop");
  });
});

describe("appendEverySpaceRows", () => {
  const row = (id: string, projectId: string) => ({ id, environmentId: "env", projectId });
  it("lists the held Space's rows, then other Spaces' rows by Space, filtered and unrepeated", () => {
    const own = row("own", "held");
    const listed = [own];
    const { rows, elsewhereKeys } = appendEverySpaceRows({
      listed,
      // Newest send first, as the every-Space partition lists them.
      everySpace: [
        row("loose", "none"),
        row("b1", "b"),
        own,
        row("a1", "a"),
        row("shown", "a"),
        row("hidden", "a"),
        row("b2", "b"),
      ],
      shownKeys: new Set(["own", "shown"]),
      filteredKeys: new Set(["hidden"]),
      keyOf: (thread) => thread.id,
      memberships: [(thread) => thread.projectId === "a", (thread) => thread.projectId === "b"],
    });
    expect(rows.map((thread) => thread.id)).toEqual(["own", "a1", "b1", "b2", "loose"]);
    expect([...elsewhereKeys]).toEqual(["a1", "b1", "b2", "loose"]);
  });
});

describe("countSpaceNeedsInput", () => {
  const members: Record<string, string[]> = {
    "github.com/acme/app": ["env-1:app", "env-2:app"],
    "github.com/me/site": ["env-1:site"],
  };
  const row = (key: string, projectId: string, group: { id: string } | null = null) => ({
    key,
    environmentId: "env-1",
    projectId,
    group,
  });

  it("counts each thread where its Space's view lists it, without filtered rows", () => {
    const grouped: SidebarSpace = { ...work, groupIds: ["g"] };
    const counts = countSpaceNeedsInput({
      spaces: [grouped, personal],
      pickableKeys: Object.keys(members),
      memberProjectKeys: (key) => members[key] ?? [],
      threads: [
        row("a", "app"),
        row("b", "site"),
        // A group member counts in the group's Space, not the rest Space that lists its project.
        row("c", "site", { id: "g" }),
        row("hidden", "app"),
      ],
      hiddenKeys: new Set(["hidden"]),
    });
    expect([...counts]).toEqual([
      ["work", 2],
      ["personal", 1],
    ]);
  });

  it("the Automations pill counts waiting automations across projects, filtered or not", () => {
    const counts = countSpaceNeedsInput({
      spaces: [work],
      pickableKeys: Object.keys(members),
      memberProjectKeys: (key) => members[key] ?? [],
      threads: [row("a", "app"), row("run", "site"), row("hidden-run", "site")],
      hiddenKeys: new Set(["hidden-run"]),
      automationKeys: new Set(["run", "hidden-run"]),
    });
    expect(counts.get(AUTOMATIONS_SPACE_ID)).toBe(2);
    expect(counts.get("work")).toBe(1);
  });

  it("an empty Space counts nothing", () => {
    const counts = countSpaceNeedsInput({
      spaces: [work, personal],
      pickableKeys: ["github.com/acme/app"],
      memberProjectKeys: (key) => members[key] ?? [],
      threads: [row("a", "app"), row("b", "site")],
      hiddenKeys: new Set(),
    });
    expect(counts.get("personal")).toBe(0);
    expect(counts.get("work")).toBe(1);
  });
});

describe("hidden rules", () => {
  const rule = (overrides: Partial<HiddenRule>): HiddenRule => ({
    id: "r",
    target: "thread",
    pattern: "",
    caseSensitive: false,
    enabled: true,
    action: "hide",
    ...overrides,
  });
  const subject = (overrides: Partial<HiddenFilterSubject> = {}): HiddenFilterSubject => ({
    key: "env-1:t1",
    projectKey: "env-1:p1",
    projectNames: ["app"],
    title: "Fix login",
    ...overrides,
  });
  const filters = (
    hiddenRules: HiddenRule[],
    explicit: { projects?: string[]; threads?: string[] } = {},
  ) =>
    compileHiddenFilters({
      hiddenRules,
      hiddenProjectKeys: explicit.projects ?? [],
      hiddenThreadKeys: explicit.threads ?? [],
    });
  const none = { hiddenProject: false, hiddenThread: false, automation: false };

  it("an invalid pattern is inert and says why; an empty one is inert", () => {
    expect(compileHiddenRule({ pattern: "^[Meta", caseSensitive: false })).toMatchObject({
      regex: null,
      error: expect.any(String),
    });
    expect(compileHiddenRule({ pattern: "", caseSensitive: false })).toEqual({
      regex: null,
      error: null,
    });
    const f = filters([rule({ pattern: "^[Meta" }), rule({ id: "e", pattern: "" })]);
    expect(f.classify(subject({ title: "[Meta] notes" }))).toEqual(none);
  });

  it("matches case-insensitively unless Aa is on, and skips disabled rules", () => {
    expect(filters([rule({ pattern: "^fix" })]).classify(subject()).hiddenThread).toBe(true);
    expect(
      filters([rule({ pattern: "^fix", caseSensitive: true })]).classify(subject()).hiddenThread,
    ).toBe(false);
    expect(
      filters([rule({ pattern: "^Fix", enabled: false })]).classify(subject()).hiddenThread,
    ).toBe(false);
  });

  it("a project rule tests the project name and a thread rule the title", () => {
    const f = filters([rule({ target: "project", pattern: "^\\[FP\\b" })]);
    expect(f.classify(subject({ projectNames: ["[FP] nightly"] }))).toEqual({
      ...none,
      hiddenProject: true,
    });
    expect(f.classify(subject({ title: "[FP] nightly" }))).toEqual(none);
    expect(f.projectHidden({ keys: ["env-2:p9"], name: "[FP] nightly" })).toBe(true);
  });

  it("a project rule matches any name the project shows under", () => {
    // A subfolder project's rows show its own title; its folder shows the repository's name.
    const names = { projectNames: ["acme", "web"] };
    const own = filters([rule({ target: "project", pattern: "^web$" })]);
    const repository = filters([rule({ target: "project", pattern: "^acme$" })]);
    expect(own.classify(subject(names)).hiddenProject).toBe(true);
    expect(repository.classify(subject(names)).hiddenProject).toBe(true);
  });

  it("explicit hides go by id, so a rename keeps them hidden", () => {
    const f = filters([], { projects: ["env-1:p1"], threads: ["env-1:t2"] });
    expect(f.classify(subject({ projectNames: ["renamed"] })).hiddenProject).toBe(true);
    expect(f.classify(subject({ key: "env-1:t2", title: "renamed" })).hiddenThread).toBe(true);
    expect(f.projectHidden({ keys: ["env-2:p1", "env-1:p1"], name: "app" })).toBe(true);
    expect(f.projectHidden({ keys: ["env-2:p1"], name: "app" })).toBe(false);
  });

  it("an automation rule files threads, or a whole project's threads, as automations", () => {
    const f = filters([
      rule({ pattern: "^\\[Grok\\]", action: "automation" }),
      rule({ id: "p", target: "project", pattern: "^bots$", action: "automation" }),
    ]);
    expect(f.classify(subject({ title: "[Grok] daily" }))).toEqual({ ...none, automation: true });
    expect(f.classify(subject({ projectNames: ["bots"] }))).toEqual({ ...none, automation: true });
    expect(f.projectHidden({ keys: [], name: "bots" })).toBe(false);
  });

  it("escapes a project name for a literal rule", () => {
    const pattern = `^${escapeRegExp("[FP] a.b (x)")}`;
    expect(new RegExp(pattern).test("[FP] a.b (x) more")).toBe(true);
    expect(new RegExp(pattern).test("[FP] aXb (x)")).toBe(false);
  });
});

// Custom (tkstang/space-window): a Space window lists one Space whatever the main window holds.
describe("resolveFixedSpaceScope", () => {
  it("reads as the held Space, with keys that follow its members", () => {
    const fixed = resolveFixedSpaceScope("personal", spaces, pickable)!;
    expect(fixed.scopeKeys).toEqual(["github.com/me/site", "env-1:/tmp/scratch"]);
    expect(resolveHeldSelection({ spaces, selection: fixed.selection }, fixed.scopeKeys)).toEqual({
      space: personal,
      appliedKeys: fixed.scopeKeys,
    });
    // A new project joins the rest Space on the next render.
    expect(
      resolveFixedSpaceScope("personal", spaces, [...pickable, "github.com/me/new"])!.scopeKeys,
    ).toEqual(["github.com/me/site", "env-1:/tmp/scratch", "github.com/me/new"]);
  });

  it("is gone once the Space is deleted, which closes its window", () => {
    expect(resolveFixedSpaceScope("work", [personal], pickable)).toBeNull();
  });
});
