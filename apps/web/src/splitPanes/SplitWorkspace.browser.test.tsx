import appCss from "../index.css?inline";
import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { compileResolvedKeybindingsConfig, DEFAULT_KEYBINDINGS } from "@t3tools/shared/keybindings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily; importing it here keeps its first transform out of the timeout.
import "~/components/ChatView";
import { readComposerDraftPrompt } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { isMacPlatform } from "~/lib/utils";
import { PROMPT_STASH_STORAGE_KEY, usePromptStashStore } from "~/promptStashStore";
import { removeLocalStorageItem } from "~/hooks/useLocalStorage";
import { useRightPanelStore } from "~/rightPanelStore";
import { dispatchCommandPalette } from "~/commandPaletteStore";
import { getRouter } from "~/router";
import {
  deleteFakeThread,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useSplitPanesStore } from "./splitPanesStore";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

const embeddedPane = (threadId: string) =>
  document.querySelector<HTMLElement>(`[data-side-chat-pane="${threadId}"]`);

it("a saved split follows the route, keeps composers apart and gives other threads full view", async () => {
  const a = threadWithHistory("thread-split-a", 1);
  const b = threadWithHistory("thread-split-b", 1);
  const c = threadWithHistory("thread-split-c", 1);
  using _environment = installFakeEnvironment([a, b, c]);
  using _splits = { [Symbol.dispose]: () => useSplitPanesStore.setState({ splits: [] }) };
  await page.viewport(1600, 900);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const refA = scopeThreadRef(ENVIRONMENT_ID, a.id);
  const refB = scopeThreadRef(ENVIRONMENT_ID, b.id);
  expect(useSplitPanesStore.getState().addPaneBeside(refA, refB)).toBe("added");

  const router = getRouter(createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${a.id}`] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  // Both threads are live side by side: A is routed, B is the embedded pane.
  await expect.element(page.getByText(`Answer 0 for ${a.id}.`)).toBeVisible();
  await expect.element(page.getByText(`Answer 0 for ${b.id}.`)).toBeVisible();
  expect(embeddedPane(b.id)).not.toBeNull();
  expect(embeddedPane(a.id)).toBeNull();

  // Typing in B's composer drafts into B only.
  const editorB = embeddedPane(b.id)!.querySelector<HTMLElement>('[data-testid="composer-editor"]');
  expect(editorB).not.toBeNull();
  await userEvent.click(editorB!);
  await cdp().send("Input.insertText", { text: "only for b" });
  await vi.waitFor(() => expect(readComposerDraftPrompt(refB)).toContain("only for b"));
  expect(readComposerDraftPrompt(refA) ?? "").not.toContain("only for b");

  // A sidebar click on B (a route change) focuses B's pane: A becomes the embedded one.
  await router.navigate({ to: `/${ENVIRONMENT_ID}/${b.id}` });
  await vi.waitFor(() => expect(embeddedPane(a.id)).not.toBeNull());
  expect(embeddedPane(b.id)).toBeNull();
  await expect.element(page.getByText(`Answer 0 for ${a.id}.`)).toBeVisible();

  // A thread outside the split shows alone.
  await router.navigate({ to: `/${ENVIRONMENT_ID}/${c.id}` });
  await expect.element(page.getByText(`Answer 0 for ${c.id}.`)).toBeVisible();
  await vi.waitFor(() => expect(document.querySelector("[data-split-pane]")).toBeNull());
  expect(embeddedPane(a.id)).toBeNull();
});

const mod = () => (isMacPlatform(navigator.platform) ? { metaKey: true } : { ctrlKey: true });

function pressOn(target: Element, init: KeyboardEventInit) {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    composed: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

const editorIn = (threadId: string) =>
  embeddedPane(threadId)?.querySelector<HTMLElement>('[data-testid="composer-editor"]') ?? null;

async function typeInto(threadId: string, text: string) {
  const editor = editorIn(threadId);
  expect(editor).not.toBeNull();
  await userEvent.click(editor!);
  await cdp().send("Input.insertText", { text });
}

/** Opens the app on `route` with one saved split of `panes`, all threads served live. */
async function openSplit(
  threads: ReadonlyArray<Parameters<typeof installFakeEnvironment>[0][number]>,
  panes: ReadonlyArray<ScopedThreadRef>,
  route: ScopedThreadRef,
  viewport: readonly [number, number] = [1600, 900],
  options?: Parameters<typeof installFakeEnvironment>[1],
) {
  const environment = installFakeEnvironment(threads, options);
  await page.viewport(viewport[0], viewport[1]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  for (const pane of panes.slice(1)) {
    expect(useSplitPanesStore.getState().addPaneBeside(panes[0]!, pane)).toBe("added");
  }
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${route.environmentId}/${route.threadId}`] }),
  );
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  return {
    router,
    [Symbol.asyncDispose]: async () => {
      await app[Symbol.asyncDispose]();
      useSplitPanesStore.setState({ splits: [], routeForward: null });
      environment[Symbol.dispose]();
    },
  };
}

it("Mod+S in one of several embedded panes stashes that pane's draft only", async () => {
  const [a, b, c] = ["thread-stash-a", "thread-stash-b", "thread-stash-c"].map((id) =>
    threadWithHistory(id, 1),
  ) as [ReturnType<typeof threadWithHistory>, ...ReturnType<typeof threadWithHistory>[]];
  const refs = [a, b!, c!].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  using _stash = {
    [Symbol.dispose]: () => {
      usePromptStashStore.setState({ entries: [] });
      removeLocalStorageItem(PROMPT_STASH_STORAGE_KEY);
    },
  };
  await using _app = await openSplit([a, b!, c!], refs, refs[0]!);
  await expect.element(page.getByText(`Answer 0 for ${c!.id}.`)).toBeVisible();

  await typeInto(c!.id, "draft for c");
  await vi.waitFor(() => expect(readComposerDraftPrompt(refs[2]!)).toContain("draft for c"));
  await typeInto(b!.id, "draft for b");
  await vi.waitFor(() => expect(readComposerDraftPrompt(refs[1]!)).toContain("draft for b"));

  const event = pressOn(editorIn(b!.id)!, { key: "s", ...mod() });
  expect(event.defaultPrevented).toBe(true);
  await vi.waitFor(() =>
    expect(usePromptStashStore.getState().entries.map((entry) => entry.prompt)).toEqual([
      "draft for b",
    ]),
  );
  expect(readComposerDraftPrompt(refs[2]!)).toContain("draft for c");
});

it("closing the command palette opened in a secondary pane gives focus back to that pane", async () => {
  const a = threadWithHistory("thread-palette-a", 1);
  const b = threadWithHistory("thread-palette-b", 1);
  const refs = [a, b].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  await using _app = await openSplit([a, b], refs, refs[0]!);
  await expect.element(page.getByText(`Answer 0 for ${b.id}.`)).toBeVisible();
  await userEvent.click(editorIn(b.id)!);
  expect(document.activeElement?.closest(`[data-side-chat-pane="${b.id}"]`)).not.toBeNull();

  // What the palette shortcut does; the test app does not bind the palette's keys.
  dispatchCommandPalette({ _tag: "SetOpen", open: true });
  await expect.element(page.getByTestId("command-palette")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByTestId("command-palette")).not.toBeInTheDocument();
  await vi.waitFor(() =>
    expect(document.activeElement?.closest(`[data-side-chat-pane="${b.id}"]`)).not.toBeNull(),
  );
});

it("a deleted routed thread hands the route to the pane beside it and leaves the split", async () => {
  const a = { ...threadWithHistory("thread-gone-a", 1), deleted: true as const };
  const b = threadWithHistory("thread-gone-b", 1);
  const c = threadWithHistory("thread-gone-c", 1);
  const refs = [a, b, c].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  await using app = await openSplit([a, b, c], refs, refs[0]!);

  await vi.waitFor(() =>
    expect(app.router.history.location.pathname).toBe(`/${ENVIRONMENT_ID}/${b.id}`),
  );
  await expect.element(page.getByText(`Answer 0 for ${c.id}.`)).toBeVisible();
  expect(embeddedPane(c.id)).not.toBeNull();
  await vi.waitFor(() =>
    expect(useSplitPanesStore.getState().splits.map((split) => split.panes)).toEqual([
      [refs[1], refs[2]],
    ]),
  );
});

it("a routed thread deleted under Settings leaves the modal open and forwards once it closes", async () => {
  const a = threadWithHistory("thread-modal-a", 1);
  const b = threadWithHistory("thread-modal-b", 1);
  const c = threadWithHistory("thread-modal-c", 1);
  const refs = [a, b, c].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  await using app = await openSplit([a, b, c], refs, refs[0]!);
  await expect.element(page.getByText(`Answer 0 for ${b.id}.`)).toBeVisible();
  await app.router.navigate({ to: "/settings/appearance" });
  await vi.waitFor(() => expect(app.router.history.location.pathname).toBe("/settings/appearance"));

  // The server deletes A while Settings covers the split.
  deleteFakeThread(a.id);
  await vi.waitFor(() =>
    expect(useSplitPanesStore.getState().splits.map((split) => split.panes)).toEqual([
      [refs[1], refs[2]],
    ]),
  );
  // Underneath, B now leads the split with C beside it; the modal's route was not replaced.
  await vi.waitFor(() => {
    expect(embeddedPane(b.id)).toBeNull();
    expect(embeddedPane(c.id)).not.toBeNull();
  });
  expect(app.router.history.location.pathname).toBe("/settings/appearance");

  // Closing Settings returns to A's route, which then moves to the pane that took its place.
  app.router.history.back();
  await vi.waitFor(() =>
    expect(app.router.history.location.pathname).toBe(`/${ENVIRONMENT_ID}/${b.id}`),
  );
  await expect.element(page.getByText(`Answer 0 for ${c.id}.`)).toBeVisible();
});

/** Loads the app's stylesheet, which browser tests do not load by default, for pane widths. */
function useAppCss(): Disposable {
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  return { [Symbol.dispose]: () => style.remove() };
}

it("resizing keeps a pane drawn at its floor from a narrower saved ratio, and reset needs room", async () => {
  const [a, b, c] = ["thread-floor-a", "thread-floor-b", "thread-floor-c"].map((id) =>
    threadWithHistory(id, 1),
  ) as [ReturnType<typeof threadWithHistory>, ...ReturnType<typeof threadWithHistory>[]];
  const refs = [a, b!, c!].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  using _style = useAppCss();
  await using _app = await openSplit([a, b!, c!], refs, refs[0]!, [1600, 900]);
  await expect.element(page.getByText(`Answer 0 for ${c!.id}.`)).toBeVisible();
  const store = useSplitPanesStore.getState();
  const splitId = store.splits[0]!.id;
  // Saved on a wider row: C's share is below what this row needs for 320px.
  store.setRatios(splitId, [0.5, 0.32, 0.18]);
  const saved = () => useSplitPanesStore.getState().splits[0]!.ratios;
  const separators = () =>
    document.querySelectorAll<HTMLElement>('[role="separator"][aria-label="Resize panes"]');
  const width = separators()[0]!.parentElement!.getBoundingClientRect().width;
  expect(0.18 * width).toBeLessThan(320);
  expect(3 * 320).toBeLessThan(width);
  // The row draws C at its 320px floor, wider than its saved share.
  const paneC = () => document.querySelector<HTMLElement>('[data-split-pane-slot="2"]')!;
  await vi.waitFor(() => expect(paneC().getBoundingClientRect().width).toBeCloseTo(320, -1));

  // A keyboard step on the A/B divider saves C at its floor, not at the 0.18 it was saved at.
  pressOn(separators()[0]!, { key: "ArrowRight" });
  await vi.waitFor(() => expect(saved()[2]).toBeGreaterThanOrEqual(320 / width - 0.005));

  // Too narrow for three 320px panes: double-click reset leaves the saved ratios alone.
  await page.viewport(900, 800);
  await vi.waitFor(() =>
    expect(separators()[0]!.parentElement!.getBoundingClientRect().width).toBeLessThan(960),
  );
  const before = saved();
  // React handles the event, and the store write it would make, synchronously.
  separators()[0]!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  expect(saved()).toEqual(before);
});

it("dragging a divider stops at a width the pane can draw and saves once, on release", async () => {
  const a = threadWithHistory("thread-drag-a", 1);
  const b = threadWithHistory("thread-drag-b", 1);
  const refs = [a, b].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  using _style = useAppCss();
  await using _app = await openSplit([a, b], refs, refs[0]!, [1200, 800]);
  await expect.element(page.getByText(`Answer 0 for ${b.id}.`)).toBeVisible();
  const separator = document.querySelector<HTMLElement>(
    '[role="separator"][aria-label="Resize panes"]',
  )!;
  const row = separator.parentElement!;
  const width = row.getBoundingClientRect().width;
  const saved = () => useSplitPanesStore.getState().splits[0]!.ratios;
  const before = saved();
  const box = separator.getBoundingClientRect();
  const y = box.top + box.height / 2;
  let x = box.left + box.width / 2;
  await cdp().send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp().send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x,
    y,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  for (let step = 0; step < 10; step += 1) {
    x -= 60;
    await cdp().send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x,
      y,
      button: "left",
      buttons: 1,
    });
  }
  // Mid-drag the panes follow the pointer, but nothing is saved yet.
  const routed = document.querySelector<HTMLElement>('[data-split-pane-focused="true"]')!;
  await vi.waitFor(() => expect(routed.getBoundingClientRect().width).toBeLessThan(width / 2 - 50));
  expect(saved()).toEqual(before);
  await cdp().send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x,
    y,
    button: "left",
    clickCount: 1,
  });

  await vi.waitFor(() => expect(saved()).not.toEqual(before));
  // The pane stopped at its 320px floor, and the saved ratio is the one on screen.
  expect(saved()[0]).toBeCloseTo(320 / width, 2);
  expect(routed.getBoundingClientRect().width).toBeCloseTo(320, -1);
});

it("a right-panel shortcut pressed in a secondary pane focuses that pane and acts on its thread", async () => {
  const a = threadWithHistory("thread-keys-a", 1);
  const b = threadWithHistory("thread-keys-b", 1);
  const refs = [a, b].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  await using app = await openSplit([a, b], refs, refs[0]!);
  using _panels = { [Symbol.dispose]: () => useRightPanelStore.setState({ byThreadKey: {} }) };
  await expect.element(page.getByText(`Answer 0 for ${b.id}.`)).toBeVisible();
  const isOpen = (ref: ScopedThreadRef) =>
    useRightPanelStore.getState().byThreadKey[scopedThreadKey(ref)]?.isOpen === true;
  const openBefore = isOpen(refs[0]!);

  await userEvent.click(editorIn(b.id)!);
  pressOn(editorIn(b.id)!, { key: "b", code: "KeyB", altKey: true, ...mod() });

  await vi.waitFor(() =>
    expect(app.router.history.location.pathname).toBe(`/${ENVIRONMENT_ID}/${b.id}`),
  );
  await vi.waitFor(() => expect(isOpen(refs[1]!)).toBe(true));
  expect(isOpen(refs[0]!)).toBe(openBefore);
});

it("a route-owned shortcut bound only in editable focus still runs after its pane takes the route", async () => {
  const a = threadWithHistory("thread-keys-edit-a", 1);
  const b = threadWithHistory("thread-keys-edit-b", 1);
  const refs = [a, b].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  const keybindings = compileResolvedKeybindingsConfig(
    DEFAULT_KEYBINDINGS.map((rule) =>
      rule.command === "rightPanel.toggle" ? { ...rule, when: "editableFocus" } : rule,
    ),
  );
  await using app = await openSplit([a, b], refs, refs[0]!, [1600, 900], { keybindings });
  using _panels = { [Symbol.dispose]: () => useRightPanelStore.setState({ byThreadKey: {} }) };
  await expect.element(page.getByText(`Answer 0 for ${b.id}.`)).toBeVisible();
  const isOpen = (ref: ScopedThreadRef) =>
    useRightPanelStore.getState().byThreadKey[scopedThreadKey(ref)]?.isOpen === true;
  expect(isOpen(refs[1]!)).toBe(false);

  await userEvent.click(editorIn(b.id)!);
  pressOn(editorIn(b.id)!, { key: "b", code: "KeyB", altKey: true, ...mod() });

  await vi.waitFor(() =>
    expect(app.router.history.location.pathname).toBe(`/${ENVIRONMENT_ID}/${b.id}`),
  );
  await vi.waitFor(() => expect(isOpen(refs[1]!)).toBe(true));
});

const sidebarRow = (ref: ScopedThreadRef) =>
  document.querySelector<HTMLElement>(`[data-sidebar-row="${scopedThreadKey(ref)}"]`);
const panes = () => useSplitPanesStore.getState().splits.map((split) => split.panes);

/** Drags a sidebar thread with real mouse input to where `to` says, then releases. */
async function dragRowTo(ref: ScopedThreadRef, to: () => { x: number; y: number }) {
  await vi.waitFor(() => expect(sidebarRow(ref)).not.toBeNull());
  const box = sidebarRow(ref)!.getBoundingClientRect();
  const y = box.top + box.height / 2;
  const mouse = { button: "left", buttons: 1 } as const;
  const at = (x: number, top: number) => ({ type: "mouseMoved" as const, x, y: top });
  await cdp().send("Input.dispatchMouseEvent", at(box.left + 60, y));
  await cdp().send("Input.dispatchMouseEvent", {
    ...at(box.left + 60, y),
    ...mouse,
    type: "mousePressed",
    clickCount: 1,
  });
  // Just past the sidebar's edge, the zones are already there to aim at.
  await cdp().send("Input.dispatchMouseEvent", { ...at(box.left + 80, y), ...mouse });
  await cdp().send("Input.dispatchMouseEvent", { ...at(box.right + 60, y), ...mouse });
  await vi.waitFor(() => expect(document.querySelector("[data-split-drop-zones]")).not.toBeNull());
  const end = to();
  await cdp().send("Input.dispatchMouseEvent", { ...at(end.x, end.y), ...mouse });
  await cdp().send("Input.dispatchMouseEvent", {
    ...at(end.x, end.y),
    type: "mouseReleased",
    button: "left",
    clickCount: 1,
  });
}

it("a sidebar thread dropped anywhere on the chat opens on that side, and on the composer does not", async () => {
  const [a, b, c] = ["thread-drop-a", "thread-drop-b", "thread-drop-c"].map((id) =>
    threadWithHistory(id, 1),
  ) as [ReturnType<typeof threadWithHistory>, ...ReturnType<typeof threadWithHistory>[]];
  const refs = [a, b!, c!].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  using _style = useAppCss();
  await using _app = await openSplit([a, b!, c!], [], refs[0]!, [1400, 900]);
  await expect.element(page.getByText(`Answer 0 for ${a.id}.`)).toBeVisible();
  const main = () => document.querySelector('[data-slot="sidebar-inset"]')!.getBoundingClientRect();

  // The composer still takes the thread as context.
  await dragRowTo(refs[1]!, () => {
    const form = document
      .querySelector('[data-chat-composer-form="true"]')!
      .getBoundingClientRect();
    return { x: form.left + form.width / 2, y: form.top + form.height / 2 };
  });
  expect(panes()).toEqual([]);

  // 60px past the sidebar is enough to open B on the left.
  await dragRowTo(refs[1]!, () => ({ x: main().left + 60, y: 300 }));
  await vi.waitFor(() => expect(panes()).toEqual([[refs[1], refs[0]]]));
  await expect.element(page.getByText(`Answer 0 for ${b!.id}.`)).toBeVisible();

  // In the split, the right side of the first pane opens C between the two.
  await dragRowTo(refs[2]!, () => {
    const first = document.querySelector('[data-split-pane-slot="0"]')!.getBoundingClientRect();
    return { x: first.right - 40, y: 300 };
  });
  await vi.waitFor(() => expect(panes()).toEqual([[refs[1], refs[2], refs[0]]]));
});

it("Option-click opens a sidebar thread beside the one on screen; a plain click still navigates", async () => {
  const a = threadWithHistory("thread-alt-a", 1);
  const b = threadWithHistory("thread-alt-b", 1);
  const refs = [a, b].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  await using app = await openSplit([a, b], [], refs[0]!);
  await expect.element(page.getByText(`Answer 0 for ${a.id}.`)).toBeVisible();
  await vi.waitFor(() => expect(sidebarRow(refs[1]!)).not.toBeNull());

  await userEvent.click(sidebarRow(refs[1]!)!, { modifiers: ["Alt"] });
  await vi.waitFor(() => expect(panes()).toEqual([[refs[0], refs[1]]]));
  expect(app.router.history.location.pathname).toBe(`/${ENVIRONMENT_ID}/${a.id}`);
  await vi.waitFor(() => expect(embeddedPane(b.id)).not.toBeNull());

  // Already in the split: the click is the sidebar's, which focuses B's pane.
  await userEvent.click(sidebarRow(refs[1]!)!, { modifiers: ["Alt"] });
  await vi.waitFor(() =>
    expect(app.router.history.location.pathname).toBe(`/${ENVIRONMENT_ID}/${b.id}`),
  );
  expect(panes()).toEqual([[refs[0], refs[1]]]);
});
