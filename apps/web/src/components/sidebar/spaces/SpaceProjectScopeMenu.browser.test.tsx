import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../../test/render";
import { useUiStateStore } from "~/uiStateStore";
import { SidebarMenu, SidebarProvider } from "../../ui/sidebar";
import { SpaceProjectScopeMenu } from "./SpaceProjectScopeMenu";
import { useSidebarSpacesStore } from "./sidebarSpacesStore";
import { DEFAULT_SIDEBAR_SPACES_STATE, resolveHeldSelection } from "./sidebarSpaces.logic";
import { EnvironmentId } from "@t3tools/contracts";

const KEYS = ["space-empty:personal"];

function setup(
  environmentFilter: {
    readonly environments: { environmentId: EnvironmentId; label: string }[];
    readonly excluded: ReadonlySet<EnvironmentId>;
  } = { environments: [], excluded: new Set() },
) {
  const initial = useSidebarSpacesStore.getState();
  const ui = useUiStateStore.getState();
  const initialKeys = ui.sidebarProjectScopeKeys;
  ui.setSidebarProjectScopeKeys(KEYS);
  useSidebarSpacesStore.setState({
    ...DEFAULT_SIDEBAR_SPACES_STATE,
    spaces: [{ id: "personal", name: "Personal", projectKeys: [], groupIds: ["research", "orch"] }],
    selection: { spaceId: "personal", appliedKeys: KEYS },
    narrowing: null,
  });
  const onSetProjectScopeKeys = vi.fn();
  const onOpenAddProject = vi.fn();
  const onChangeEnvironmentFilter = vi.fn();
  return {
    onSetProjectScopeKeys,
    onOpenAddProject,
    onChangeEnvironmentFilter,
    element: (
      <SidebarProvider>
        <SidebarMenu>
          <SpaceProjectScopeMenu
            groupChoices={[
              { key: "messaging", label: "Agent Messaging" },
              { key: "orch", label: "Orchestration" },
              { key: "research", label: "Research" },
            ]}
            scopeGroups={[]}
            scopedProjectGroups={[]}
            projectScopeKeys={[]}
            showProjectEnvironments={false}
            primaryEnvironmentId={null}
            environmentMachineById={new Map()}
            environments={environmentFilter.environments}
            excludedEnvironmentIds={environmentFilter.excluded}
            onChangeEnvironmentFilter={onChangeEnvironmentFilter}
            keybindings={[]}
            onSetProjectScopeKeys={onSetProjectScopeKeys}
            onToggleProjectScopeKey={() => {}}
            onProjectMenu={() => {}}
            onOpenProjectSettings={() => {}}
            onOpenAddProject={onOpenAddProject}
          />
        </SidebarMenu>
      </SidebarProvider>
    ),
    [Symbol.dispose]() {
      useSidebarSpacesStore.setState(initial);
      ui.setSidebarProjectScopeKeys(initialKeys);
    },
  };
}

const groupIds = () => useSidebarSpacesStore.getState().spaces[0]!.groupIds;
const narrowedGroups = () => useSidebarSpacesStore.getState().narrowing?.groupIds ?? null;
const held = () =>
  resolveHeldSelection(
    useSidebarSpacesStore.getState(),
    useUiStateStore.getState().sidebarProjectScopeKeys,
  )?.space.id;

it("filters within a held Space and edits its membership without leaving it", async () => {
  using state = setup();
  await using screen = await render(state.element);

  // Click narrows to one member and closes; the filter keys are never rewritten.
  await screen.getByRole("combobox", { name: "Space: Personal" }).click();
  await page.getByRole("option", { name: "Research" }).click();
  expect(narrowedGroups()).toEqual(["research"]);
  expect(state.onSetProjectScopeKeys).toHaveBeenLastCalledWith(KEYS);
  await expect.element(page.getByRole("option", { name: "Research" })).not.toBeInTheDocument();

  // Shift-click adds and removes while the menu stays open; removing the last lists the Space.
  await screen.getByRole("combobox", { name: "Personal: Research" }).click();
  await userEvent.keyboard("{Shift>}");
  await page.getByRole("option", { name: "Orchestration" }).click();
  expect(narrowedGroups()).toEqual(["research", "orch"]);
  await page.getByRole("option", { name: "Research" }).click();
  await page.getByRole("option", { name: "Orchestration" }).click();
  await userEvent.keyboard("{/Shift}");
  expect(useSidebarSpacesStore.getState().narrowing).toBeNull();
  expect(held()).toBe("personal");

  // "Add to" adds and stays open; the × removes without narrowing.
  await page.getByRole("option", { name: "Agent Messaging" }).click();
  expect(useSidebarSpacesStore.getState().spaces[0]!.groupIds).toEqual([
    "research",
    "orch",
    "messaging",
  ]);
  const research = page.getByRole("option", { name: "Research" });
  await research.hover();
  await research.getByRole("button", { name: "Remove from Personal" }).click();
  expect(useSidebarSpacesStore.getState().spaces[0]!.groupIds).toEqual(["orch", "messaging"]);
  expect(useSidebarSpacesStore.getState().narrowing).toBeNull();
  expect(held()).toBe("personal");
});

it("keeps upstream's project filter outside a user Space", async () => {
  using state = setup();
  useSidebarSpacesStore.getState().setSelection(null);
  useUiStateStore.getState().setSidebarProjectScopeKeys([]);
  await using screen = await render(state.element);
  await expect.element(screen.getByRole("combobox", { name: "Projects" })).toBeInTheDocument();
});

it("removing a narrowed member prunes the narrowing and keeps the Space held", async () => {
  using state = setup();
  await using screen = await render(state.element);
  await screen.getByRole("combobox", { name: "Space: Personal" }).click();
  await page.getByRole("option", { name: "Research" }).click();
  expect(narrowedGroups()).toEqual(["research"]);
  await screen.getByRole("combobox", { name: "Personal: Research" }).click();
  const research = page.getByRole("option", { name: "Research" });
  await research.hover();
  await research.getByRole("button", { name: "Remove from Personal" }).click();
  expect(groupIds()).toEqual(["orch"]);
  expect(useSidebarSpacesStore.getState().narrowing).toBeNull();
  expect(held()).toBe("personal");
});

it("Mod+Backspace removes the highlighted member only while the search is empty", async () => {
  using state = setup();
  await using screen = await render(state.element);
  await screen.getByRole("combobox", { name: "Space: Personal" }).click();
  // Typing highlights the matching member; the shortcut must edit the query instead.
  await userEvent.keyboard("res");
  await userEvent.keyboard("{Control>}{Backspace}{/Control}");
  expect(groupIds()).toEqual(["research", "orch"]);
  await page.getByRole("combobox", { name: "Search projects and groups" }).fill("");
  await page.getByRole("option", { name: "Research" }).hover();
  await userEvent.keyboard("{Control>}{Backspace}{/Control}");
  expect(groupIds()).toEqual(["orch"]);
  // The removed row moved to Add; pressing again must not add it back.
  await userEvent.keyboard("{Control>}{Backspace}{/Control}");
  expect(groupIds()).not.toContain("research");
});

it("keeps upstream's Add project row in a Space", async () => {
  using state = setup();
  await using screen = await render(state.element);
  await screen.getByRole("combobox", { name: "Space: Personal" }).click();
  await page.getByRole("option", { name: "Add project" }).click();
  expect(state.onOpenAddProject).toHaveBeenCalledTimes(1);
});

it("shows upstream's environment filter inside a held Space", async () => {
  const studio = EnvironmentId.make("env-studio");
  const mini = EnvironmentId.make("env-mini");
  using state = setup({
    environments: [
      { environmentId: studio, label: "Studio" },
      { environmentId: mini, label: "Mini" },
    ],
    excluded: new Set([mini]),
  });
  await using screen = await render(state.element);

  await screen.getByRole("combobox", { name: "Space: Personal · Studio" }).click();
  await page.getByRole("checkbox", { name: "Mini" }).click();
  expect(state.onChangeEnvironmentFilter).toHaveBeenLastCalledWith(new Set());
  expect(held()).toBe("personal");
});
