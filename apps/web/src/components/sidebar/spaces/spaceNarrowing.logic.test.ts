import { describe, expect, it } from "vite-plus/test";

import { AUTOMATIONS_SPACE_ID, spaceMembership, type SidebarSpace } from "./sidebarSpaces.logic";
import {
  buildSpaceScopeMenu,
  nextSpaceNarrowing,
  parseSpaceScopeItemValue,
  pruneSpaceNarrowing,
  resolveListedHeldSpace,
  resolveListedScopeKeys,
  resolveSpaceNarrowing,
  resolveSplitScopeSpace,
  spaceScopeItemValue,
  type SpaceNarrowing,
} from "./spaceNarrowing.logic";

const personal: SidebarSpace = {
  id: "personal",
  name: "Personal",
  projectKeys: ["stoa", "vault"],
  groupIds: ["research", "orchestration"],
  threadKeys: ["env:t-1"],
};
const unspaced: SidebarSpace = { id: "unspaced", name: "Unspaced", projectKeys: [], rest: true };
const spaces = [unspaced, personal];
const heldPersonal = {
  spaces,
  selection: { spaceId: "personal", appliedKeys: ["stoa", "vault"] },
};
const narrowTo = (projectKeys: string[], groupIds: string[] = []): SpaceNarrowing => ({
  spaceId: "personal",
  projectKeys,
  groupIds,
});

describe("resolveSplitScopeSpace", () => {
  it("splits the dropdown only inside a held user Space", () => {
    expect(resolveSplitScopeSpace(heldPersonal, ["stoa", "vault"])?.id).toBe("personal");
    // All: no selection.
    expect(resolveSplitScopeSpace({ spaces, selection: null }, [])).toBeNull();
    // Custom: the filter no longer has the keys written for the Space.
    expect(resolveSplitScopeSpace(heldPersonal, ["stoa"])).toBeNull();
    // Automations is not a listed Space.
    expect(
      resolveSplitScopeSpace(
        { spaces, selection: { spaceId: AUTOMATIONS_SPACE_ID, appliedKeys: [] } },
        [],
      ),
    ).toBeNull();
    // Unspaced is computed, so it keeps the plain filter.
    expect(
      resolveSplitScopeSpace(
        { spaces, selection: { spaceId: "unspaced", appliedKeys: ["other"] } },
        ["other"],
      ),
    ).toBeNull();
  });
});

describe("nextSpaceNarrowing", () => {
  it("narrows to one member on click and replaces an earlier narrowing", () => {
    expect(nextSpaceNarrowing(personal, null, "projectKeys", "stoa", "only")).toEqual(
      narrowTo(["stoa"]),
    );
    expect(
      nextSpaceNarrowing(personal, narrowTo(["stoa"]), "groupIds", "research", "only"),
    ).toEqual(narrowTo([], ["research"]));
  });

  it("adds and removes with Shift-click, and removing the last returns to the whole Space", () => {
    const one = nextSpaceNarrowing(personal, null, "projectKeys", "stoa", "toggle");
    expect(one).toEqual(narrowTo(["stoa"]));
    const two = nextSpaceNarrowing(personal, one, "groupIds", "research", "toggle");
    expect(two).toEqual(narrowTo(["stoa"], ["research"]));
    const back = nextSpaceNarrowing(personal, two, "projectKeys", "stoa", "toggle");
    expect(back).toEqual(narrowTo([], ["research"]));
    expect(nextSpaceNarrowing(personal, back, "groupIds", "research", "toggle")).toBeNull();
  });

  it("ignores a key the Space does not hold and another Space's narrowing", () => {
    expect(nextSpaceNarrowing(personal, null, "projectKeys", "metas", "only")).toBeNull();
    const other = { spaceId: "work", projectKeys: ["stoa"], groupIds: [] };
    expect(nextSpaceNarrowing(personal, other, "projectKeys", "vault", "toggle")).toEqual(
      narrowTo(["vault"]),
    );
  });
});

describe("pruneSpaceNarrowing", () => {
  it("drops a member taken out of the Space and keeps the rest", () => {
    const narrowing = narrowTo(["stoa", "vault"], ["research"]);
    const edited = [{ ...personal, projectKeys: ["vault"] }];
    expect(pruneSpaceNarrowing(narrowing, edited)).toEqual(narrowTo(["vault"], ["research"]));
  });

  it("clears the narrowing when nothing is left or the Space is gone", () => {
    expect(
      pruneSpaceNarrowing(narrowTo([], ["research"]), [{ ...personal, groupIds: [] }]),
    ).toBeNull();
    expect(pruneSpaceNarrowing(narrowTo(["stoa"]), [unspaced])).toBeNull();
  });

  it("returns the same object when nothing changed", () => {
    const narrowing = narrowTo(["stoa"]);
    expect(pruneSpaceNarrowing(narrowing, spaces)).toBe(narrowing);
  });

  it("ignores stale members when resolving even before a prune", () => {
    expect(resolveSpaceNarrowing(personal, narrowTo(["metas"]))).toBeNull();
  });
});

const threadRow = { environmentId: "env", projectId: "other", id: "t-1" };

describe("resolveListedHeldSpace", () => {
  it("lists the whole Space and the stored keys while not narrowed", () => {
    const listed = resolveListedHeldSpace({ ...heldPersonal, narrowing: null }, ["stoa", "vault"]);
    expect(listed?.space).toBe(personal);
    expect(resolveListedScopeKeys({ ...heldPersonal, narrowing: null }, ["stoa", "vault"])).toEqual(
      ["stoa", "vault"],
    );
  });

  it("keeps the Space held and lists only a narrowed project", () => {
    const state = { ...heldPersonal, narrowing: narrowTo(["stoa"]) };
    const listed = resolveListedHeldSpace(state, ["stoa", "vault"]);
    expect(listed?.appliedKeys).toEqual(["stoa"]);
    expect(resolveListedScopeKeys(state, ["stoa", "vault"])).toEqual(["stoa"]);
    const { includes } = spaceMembership(listed!.space, spaces, new Set(["env:stoa-id"]));
    expect(includes({ environmentId: "env", projectId: "stoa-id" })).toBe(true);
    // A group the whole Space holds no longer lists while narrowed to a project.
    expect(includes({ environmentId: "env", projectId: "other", group: { id: "research" } })).toBe(
      false,
    );
    // So does a thread the whole Space lists directly.
    expect(spaceMembership(personal, spaces, null).includes({ ...threadRow })).toBe(true);
    expect(includes(threadRow)).toBe(false);
  });

  it("lists only a narrowed group's members, with no project in scope", () => {
    const state = { ...heldPersonal, narrowing: narrowTo([], ["research"]) };
    const listed = resolveListedHeldSpace(state, ["stoa", "vault"]);
    expect(listed?.appliedKeys).toEqual(["space-empty:personal"]);
    const membership = spaceMembership(listed!.space, spaces, null);
    expect(membership.hasRowMembers).toBe(true);
    expect(
      membership.includes({
        environmentId: "env",
        projectId: "stoa-id",
        group: { id: "research" },
      }),
    ).toBe(true);
    expect(
      membership.includes({
        environmentId: "env",
        projectId: "stoa-id",
        group: { id: "orchestration" },
      }),
    ).toBe(false);
    expect(membership.includes({ environmentId: "env", projectId: "stoa-id" })).toBe(false);
  });

  it("ignores narrowing once the Space is no longer held", () => {
    const state = { ...heldPersonal, narrowing: narrowTo(["stoa"]) };
    expect(resolveListedHeldSpace(state, ["metas"])).toBeNull();
    expect(resolveListedScopeKeys(state, ["metas"])).toEqual(["metas"]);
  });
});

describe("buildSpaceScopeMenu", () => {
  const projects = [
    { key: "metas", label: "tkstang/metas" },
    { key: "stoa", label: "tkstang/stoa" },
    { key: "vault", label: "Vault" },
  ];
  const groups = [
    { key: "orchestration", label: "Orchestration" },
    { key: "research", label: "Research" },
    { key: "messaging", label: "Agent Messaging" },
  ];
  const space: SidebarSpace = {
    id: "personal",
    name: "Personal",
    projectKeys: ["stoa", "offline"],
    groupIds: ["research", "orchestration"],
  };

  it("splits members from candidates, keeping members that have not loaded", () => {
    const model = buildSpaceScopeMenu({ space, projects, groups, query: "" });
    expect(model.showAll).toBe(true);
    expect(model.inItems.map(model.labelOf)).toEqual([
      "tkstang/stoa",
      "Unavailable · offline",
      "Orchestration",
      "Research",
    ]);
    expect(model.addItems.map(model.labelOf)).toEqual([
      "tkstang/metas",
      "Vault",
      "Agent Messaging",
    ]);
  });

  it("leaves out members it cannot label while environments are filtered", () => {
    const model = buildSpaceScopeMenu({
      space: { ...space, groupIds: ["research", "laptop-only"] },
      projects,
      groups,
      query: "",
      hideUnavailable: true,
    });
    expect(model.inItems.map(model.labelOf)).toEqual(["tkstang/stoa", "Research"]);
  });

  it("filters both sections by search and hides All of the Space", () => {
    const model = buildSpaceScopeMenu({ space, projects, groups, query: "tkstang" });
    expect(model.showAll).toBe(false);
    expect(model.inItems.map(model.labelOf)).toEqual(["tkstang/stoa"]);
    expect(model.addItems.map(model.labelOf)).toEqual(["tkstang/metas"]);
  });

  it("round-trips item values, including keys with colons", () => {
    const item = { section: "in" as const, field: "projectKeys" as const, key: "env:project:x" };
    expect(parseSpaceScopeItemValue(spaceScopeItemValue(item))).toEqual(item);
    expect(parseSpaceScopeItemValue("space:all")).toBeNull();
  });
});
