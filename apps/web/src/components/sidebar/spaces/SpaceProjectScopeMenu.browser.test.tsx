import "~/index.css";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../../test/render";
import { useUiStateStore } from "~/uiStateStore";
import { SidebarMenu, SidebarProvider } from "../../ui/sidebar";
import { SpaceProjectScopeMenu } from "./SpaceProjectScopeMenu";
import { useSidebarSpacesStore } from "./sidebarSpacesStore";
import { DEFAULT_SIDEBAR_SPACES_STATE, resolveHeldSelection } from "./sidebarSpaces.logic";

const KEYS = ["space-empty:personal"];

function setup() {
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
  const thread = (id: string, name: string) =>
    ({ group: { id, name }, archivedAt: null }) as unknown as EnvironmentThreadShell;
  const onSetProjectScopeKeys = vi.fn();
  return {
    onSetProjectScopeKeys,
    element: (
      <SidebarProvider>
        <SidebarMenu>
          <SpaceProjectScopeMenu
            threads={[
              thread("research", "Research"),
              thread("orch", "Orchestration"),
              thread("messaging", "Agent Messaging"),
            ]}
            scopeGroups={[]}
            scopedProjectGroups={[]}
            projectScopeKeys={[]}
            showProjectEnvironments={false}
            primaryEnvironmentId={null}
            environmentMachineById={new Map()}
            environments={[]}
            excludedEnvironmentIds={new Set()}
            onChangeEnvironmentFilter={() => {}}
            keybindings={[]}
            onSetProjectScopeKeys={onSetProjectScopeKeys}
            onToggleProjectScopeKey={() => {}}
            onProjectMenu={() => {}}
            onOpenProjectSettings={() => {}}
            onOpenAddProject={() => {}}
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
