import "~/index.css";
import { createRef } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { act, render, stubGlobal } from "../../../../test/render";
import { useUiStateStore } from "~/uiStateStore";
import { ConfirmDialogHost } from "../../ConfirmDialogHost";
import { HistorySwipeNavigation } from "../../HistorySwipeNavigation";
import { SidebarContent } from "../../ui/sidebar";
import { SidebarSpaceBar } from "./SidebarSpaceBar";
import { useSidebarSpacesStore } from "./sidebarSpacesStore";
import { DEFAULT_SIDEBAR_SPACES_STATE } from "./sidebarSpaces.logic";

function setup() {
  const initial = useSidebarSpacesStore.getState();
  const ui = useUiStateStore.getState();
  ui.setSidebarProjectScopeKeys([]);
  useSidebarSpacesStore.setState({
    ...DEFAULT_SIDEBAR_SPACES_STATE,
    spaces: [
      { id: "work", name: "Work", projectKeys: ["one"], groupIds: ["group"] },
      { id: "notes", name: "Notes", projectKeys: ["two"] },
    ],
  });
  const ref = createRef<HTMLDivElement>();
  return {
    element: (
      <>
        <div data-app-sidebar="">
          <SidebarContent
            ref={ref}
            fixedHeader={
              <SidebarSpaceBar
                scopeGroups={[]}
                projectScopeKeys={[]}
                onSetProjectScopeKeys={(keys) => ui.setSidebarProjectScopeKeys([...keys])}
                gestureContainerRef={ref}
                needsInputThreads={[]}
                filteredKeys={new Set()}
                automationKeys={new Set()}
                hiddenProjectCount={0}
                hiddenThreadCount={0}
                automationCount={0}
              />
            }
          >
            <span>Thread row</span>
          </SidebarContent>
        </div>
        <main>Chat pane</main>
        <HistorySwipeNavigation />
      </>
    ),
    [Symbol.dispose]() {
      useSidebarSpacesStore.setState(initial);
      ui.setSidebarProjectScopeKeys(ui.sidebarProjectScopeKeys);
    },
  };
}

it("routes header and list swipes to Spaces, leaving chat and disabled swipes to history", async () => {
  using state = setup();
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  using _back = vi.spyOn(window.navigation, "canGoBack", "get").mockReturnValue(true);
  using _forward = vi.spyOn(window.navigation, "canGoForward", "get").mockReturnValue(true);
  using back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  using forward = vi.spyOn(window.history, "forward").mockImplementation(() => {});
  const ends = new Set<() => void>();
  using _bridge = stubGlobal("desktopBridge", {
    onTrackpadScrollBegin: () => () => {},
    onTrackpadScrollEnd: (end: () => void) => {
      ends.add(end);
      return () => ends.delete(end);
    },
  });
  await using screen = await render(state.element);
  const swipe = async (target: Element, deltaX: number) =>
    act(() => {
      for (const x of [deltaX, deltaX, 0])
        target.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaX: x }));
      for (const end of ends) end();
    });
  const row = screen.getByText("Thread row").element();
  await swipe(screen.getByRole("button", { name: "All" }).element(), 170);
  await expect
    .element(screen.getByRole("button", { name: "Work" }))
    .toHaveAttribute("aria-pressed", "true");
  await swipe(row, 170);
  await expect
    .element(screen.getByRole("button", { name: "Notes" }))
    .toHaveAttribute("aria-pressed", "true");
  // The Automations Space comes last (custom, tkstang/sidebar-attention).
  await swipe(row, 170);
  await expect
    .element(screen.getByRole("button", { name: "Automations" }))
    .toHaveAttribute("aria-pressed", "true");
  await swipe(row, 170);
  expect(forward).not.toHaveBeenCalled();
  await swipe(row, -170);
  await expect
    .element(screen.getByRole("button", { name: "Notes" }))
    .toHaveAttribute("aria-pressed", "true");
  expect(back).not.toHaveBeenCalled();
  await swipe(screen.getByText("Chat pane").element(), -170);
  expect(back).toHaveBeenCalledTimes(1);
  await act(() => useSidebarSpacesStore.getState().setSwipeEnabled(false));
  await swipe(row, -170);
  expect(back).toHaveBeenCalledTimes(2);
});

it("renames the right-clicked Space without activating it or losing membership", async () => {
  using state = setup();
  await using screen = await render(state.element);
  await screen.getByRole("button", { name: "Work" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename Space…" }).click();
  const name = page.getByRole("textbox", { name: "Space name" });
  await expect.element(name).toHaveValue("Work");
  await name.fill("  Client  ");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect
    .element(screen.getByRole("button", { name: "Client" }))
    .toHaveAttribute("aria-pressed", "false");
  expect(useSidebarSpacesStore.getState().spaces[0]).toEqual({
    id: "work",
    name: "Client",
    projectKeys: ["one"],
    groupIds: ["group"],
  });
  expect(useSidebarSpacesStore.getState().selection).toBeNull();
});

it("marks a narrowed Space and re-picking its pill lists the whole Space again", async () => {
  using state = setup();
  await using screen = await render(state.element);
  await screen.getByRole("button", { name: "Work" }).click();
  await act(() =>
    useSidebarSpacesStore
      .getState()
      .setNarrowing({ spaceId: "work", projectKeys: ["one"], groupIds: [] }),
  );
  const narrowedPill = screen.getByRole("button", { name: /^Work.*narrowed$/ });
  await expect.element(narrowedPill).toHaveAttribute("aria-pressed", "true");
  await narrowedPill.click();
  expect(useSidebarSpacesStore.getState().narrowing).toBeNull();
  await expect
    .element(screen.getByRole("button", { name: "Work", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
});

it("deletes the active Space from the ⋯ menu only after confirming", async () => {
  using state = setup();
  await using screen = await render(
    <>
      {state.element}
      <ConfirmDialogHost />
    </>,
  );
  await screen.getByRole("button", { name: "Work" }).click();
  const deleteWork = async () => {
    await screen.getByRole("button", { name: "Spaces", exact: true }).click();
    await page.getByRole("menuitem", { name: "Delete Work" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect.element(dialog.getByText("Delete Work?", { exact: true })).toBeVisible();
    await expect
      .element(
        dialog.getByText(
          "Its projects, thread groups and threads stay; only the Space is removed.",
          { exact: true },
        ),
      )
      .toBeVisible();
    return dialog;
  };
  await (await deleteWork()).getByRole("button", { name: "Cancel" }).click();
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  expect(useSidebarSpacesStore.getState().spaces.map((space) => space.id)).toEqual([
    "work",
    "notes",
  ]);
  await (await deleteWork()).getByRole("button", { name: "Confirm", exact: true }).click();
  await expect
    .poll(() => useSidebarSpacesStore.getState().spaces.map((space) => space.id))
    .toEqual(["notes"]);
  expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual([]);
});

// Custom (tkstang/space-window): a Space window needs the desktop app, as thread pop-outs do. The
// desktop case needs Electron (vi.mock is banned here), so it is checked by hand.
it("offers no Space window outside the desktop app", async () => {
  using state = setup();
  await using screen = await render(state.element);
  await screen.getByRole("button", { name: "Work" }).click({ button: "right" });
  await expect.element(page.getByRole("menuitem", { name: "Rename Space…" })).toBeVisible();
  await expect
    .element(page.getByRole("menuitem", { name: "Open in new window" }))
    .not.toBeInTheDocument();
});
