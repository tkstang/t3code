import { describe, expect, it } from "vite-plus/test";

import { sidebarProjectNamesOf } from "./useSidebarProjectGroups";

const repositoryIdentity = {
  canonicalKey: "github.com/acme/acme",
  rootPath: "/projects/acme",
} as const;

function project(id: string, title: string, workspaceRoot: string, inRepository = true) {
  return {
    environmentId: "env-1",
    id,
    title,
    workspaceRoot,
    repositoryIdentity: inRepository ? repositoryIdentity : null,
  } as unknown as Parameters<typeof sidebarProjectNamesOf>[1][number];
}

describe("sidebarProjectNamesOf", () => {
  // regression: since 6303 a subfolder project's rows show its own title, so rules must see it.
  it("names a subfolder project by its folder and by its own title", () => {
    const root = project("root", "acme-root", "/projects/acme");
    const web = project("web", "web", "/projects/acme/apps/web");
    const loose = project("loose", "notes", "/projects/notes", false);
    const namesOf = sidebarProjectNamesOf(
      [
        {
          projectKey: "github.com/acme/acme",
          displayName: "acme",
          memberProjectRefs: [
            { environmentId: "env-1", projectId: "root" },
            { environmentId: "env-1", projectId: "web" },
          ],
        },
      ],
      [root, web, loose],
    );
    expect(namesOf({ environmentId: "env-1", projectId: "web" })).toEqual(["acme", "web"]);
    expect(namesOf({ environmentId: "env-1", projectId: "root" })).toEqual(["acme"]);
    expect(namesOf({ environmentId: "env-1", projectId: "loose" })).toEqual(["notes"]);
    expect(namesOf({ environmentId: "env-1", projectId: "gone" })).toEqual([]);
  });
});
