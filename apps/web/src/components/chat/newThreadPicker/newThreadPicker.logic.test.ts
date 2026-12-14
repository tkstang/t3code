import { describe, expect, it } from "vite-plus/test";

import type { SidebarSpace } from "../../sidebar/spaces/sidebarSpaces.logic";
import {
  formatLandsIn,
  resolveHeldSpaceHint,
  resolveLandingSpaces,
  resolvePickerSpaceScope,
} from "./newThreadPicker.logic";

const members: Record<string, string[]> = {
  "github.com/acme/app": ["env-1:app", "env-2:app"],
  "github.com/me/site": ["env-1:site"],
  "github.com/me/notes": ["env-1:notes"],
};
const pickableKeys = Object.keys(members);
const work: SidebarSpace = { id: "work", name: "Work", projectKeys: ["github.com/acme/app"] };
const reading: SidebarSpace = {
  id: "reading",
  name: "Reading",
  projectKeys: [],
  groupIds: ["research"],
};
const side: SidebarSpace = {
  id: "side",
  name: "Side",
  projectKeys: ["github.com/me/site"],
  groupIds: ["research"],
};
const unspaced: SidebarSpace = { id: "unspaced", name: "Unspaced", projectKeys: [], rest: true };

function landsIn(spaces: SidebarSpace[], projectId: string, groupId: string | null = null) {
  return formatLandsIn(
    resolveLandingSpaces({
      spaces,
      pickableKeys,
      memberProjectKeys: (key) => members[key] ?? [],
      row: { environmentId: "env-1", projectId, group: groupId === null ? null : { id: groupId } },
    }),
  );
}

describe("resolveLandingSpaces", () => {
  it("a group alone places the thread in the group's Space", () => {
    expect(landsIn([work, reading, unspaced], "notes", "research")).toBe("Reading");
  });

  it("a project alone places the thread in the project's Space", () => {
    expect(landsIn([work, reading, unspaced], "app")).toBe("Work");
  });

  it("a project and a group in different Spaces land in both", () => {
    expect(landsIn([work, reading, unspaced], "app", "research")).toBe("Work, Reading");
  });

  it("a group in two Spaces lands in both, and a claimed group keeps it out of Unspaced", () => {
    expect(landsIn([work, reading, side, unspaced], "notes", "research")).toBe("Reading, Side");
  });

  it("nothing in any Space lands in Unspaced, by its name, or reads Unspaced without one", () => {
    expect(landsIn([work, { ...unspaced, name: "Inbox" }], "notes", "other")).toBe("Inbox");
    expect(landsIn([work, reading], "notes")).toBe("Unspaced");
  });
});

describe("a draft listed directly in a Space", () => {
  it("lands in that Space and stays out of Unspaced", () => {
    const personal: SidebarSpace = {
      id: "personal",
      name: "Personal",
      projectKeys: [],
      threadKeys: ["env-1:draft-thread"],
    };
    const land = (threadId: string) =>
      formatLandsIn(
        resolveLandingSpaces({
          spaces: [work, personal, unspaced],
          pickableKeys,
          memberProjectKeys: (key) => members[key] ?? [],
          row: { environmentId: "env-1", projectId: "notes", group: null, threadId },
        }),
      );
    expect(land("draft-thread")).toBe("Personal");
    // The draft keeps its thread id when its machine changes, and so keeps its Space.
    expect(
      formatLandsIn(
        resolveLandingSpaces({
          spaces: [work, personal, unspaced],
          pickableKeys,
          memberProjectKeys: (key) => members[key] ?? [],
          row: {
            environmentId: "env-2",
            projectId: "notes",
            group: null,
            threadId: "draft-thread",
          },
        }),
      ),
    ).toBe("Personal");
    expect(land("other-thread")).toBe("Unspaced");
  });
});

describe("resolveHeldSpaceHint", () => {
  const landing = [work];

  it("offers to add the project when the thread would not list in the held Space", () => {
    expect(
      resolveHeldSpaceHint({ heldSpace: side, landing, projectKey: "github.com/acme/app" }),
    ).toEqual({ spaceId: "side", spaceName: "Side", projectKey: "github.com/acme/app" });
  });

  it("stays hidden when the thread lists in the held Space, or nothing real is held", () => {
    expect(
      resolveHeldSpaceHint({ heldSpace: work, landing, projectKey: "github.com/acme/app" }),
    ).toBeNull();
    expect(
      resolveHeldSpaceHint({ heldSpace: unspaced, landing, projectKey: "github.com/acme/app" }),
    ).toBeNull();
    expect(
      resolveHeldSpaceHint({ heldSpace: null, landing, projectKey: "github.com/acme/app" }),
    ).toBeNull();
  });

  it("stays hidden when the held Space already lists the project, so the action never removes it", () => {
    expect(
      resolveHeldSpaceHint({ heldSpace: side, landing, projectKey: "github.com/me/site" }),
    ).toBeNull();
  });
});

describe("resolvePickerSpaceScope", () => {
  it("starts with the held Space's projects and keeps the draft's own project", () => {
    const scope = resolvePickerSpaceScope({
      heldSpace: work,
      pickableKeys,
      activeProjectKey: "github.com/me/notes",
    });
    expect([...(scope?.keys ?? [])]).toEqual(["github.com/acme/app", "github.com/me/notes"]);
  });

  it("lists every project for Unspaced or a Space with no loaded project", () => {
    expect(
      resolvePickerSpaceScope({ heldSpace: unspaced, pickableKeys, activeProjectKey: "" }),
    ).toBe(null);
    expect(
      resolvePickerSpaceScope({ heldSpace: reading, pickableKeys, activeProjectKey: "" }),
    ).toBe(null);
  });
});
