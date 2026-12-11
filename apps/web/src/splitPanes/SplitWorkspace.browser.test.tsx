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
import { readComposerDraftPrompt, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { isMacPlatform } from "~/lib/utils";
import { PROMPT_STASH_STORAGE_KEY, usePromptStashStore } from "~/promptStashStore";
import { removeLocalStorageItem } from "~/hooks/useLocalStorage";
import { useRightPanelStore } from "~/rightPanelStore";
import { useTerminalUiStateStore } from "~/terminalUiStateStore";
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
import { MessageId, type ScopedThreadRef } from "@t3tools/contracts";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import { panesOf } from "./splitPanes.logic";
import { useSplitPanesStore } from "./splitPanesStore";
import { leaf, type PaneNode } from "./splitTree";

// The socket is the only fake layer.
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the same two fakes as upstream's ChatView browser tests, which its config exempts by name
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the same two fakes as upstream's ChatView browser tests, which its config exempts by name
vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

const branch = (axis: "row" | "column", nodes: ReadonlyArray<PaneNode>): PaneNode => ({
  kind: "branch",
  axis,
  children: nodes.map((node) => ({ weight: 1 / nodes.length, node })),
});
const rowOf = (refs: ReadonlyArray<ScopedThreadRef>) => branch("row", refs.map(leaf));
const saveSplit = (root: PaneNode) =>
  useSplitPanesStore.setState({ splits: [{ id: "split", root }] });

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
  saveSplit(rowOf([refA, refB]));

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
  editorB!.focus();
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
  // Focused as the keyboard would: a click would also make this the routed pane.
  editor!.focus();
  await cdp().send("Input.insertText", { text });
}

/** Opens the app on `route` with `saved`, if any, as the one split; all threads are served live. */
async function openSplit(
  threads: ReadonlyArray<Parameters<typeof installFakeEnvironment>[0][number]>,
  saved: PaneNode | null,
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
  if (saved !== null) saveSplit(saved);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${route.environmentId}/${route.threadId}`] }),
  );
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  return {
    router,
    [Symbol.asyncDispose]: async () => {
      await app[Symbol.asyncDispose]();
      useSplitPanesStore.setState({ splits: [], routeForward: null, expandedKey: null });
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
  await using _app = await openSplit([a, b!, c!], rowOf(refs), refs[0]!);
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
  await using _app = await openSplit([a, b], rowOf(refs), refs[0]!);
  await expect.element(page.getByText(`Answer 0 for ${b.id}.`)).toBeVisible();
  editorIn(b.id)!.focus();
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
  await using app = await openSplit([a, b, c], rowOf(refs), refs[0]!);

  await vi.waitFor(() =>
    expect(app.router.history.location.pathname).toBe(`/${ENVIRONMENT_ID}/${b.id}`),
  );
  await expect.element(page.getByText(`Answer 0 for ${c.id}.`)).toBeVisible();
  expect(embeddedPane(c.id)).not.toBeNull();
  await vi.waitFor(() =>
    expect(useSplitPanesStore.getState().splits.map(panesOf)).toEqual([[refs[1], refs[2]]]),
  );
});

it("a routed thread deleted under Settings leaves the modal open and forwards once it closes", async () => {
  const a = threadWithHistory("thread-modal-a", 1);
  const b = threadWithHistory("thread-modal-b", 1);
  const c = threadWithHistory("thread-modal-c", 1);
  const refs = [a, b, c].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  await using app = await openSplit([a, b, c], rowOf(refs), refs[0]!);
  await expect.element(page.getByText(`Answer 0 for ${b.id}.`)).toBeVisible();
  await app.router.navigate({ to: "/settings/appearance" });
  await vi.waitFor(() => expect(app.router.history.location.pathname).toBe("/settings/appearance"));

  // The server deletes A while Settings covers the split.
  deleteFakeThread(a.id);
  await vi.waitFor(() =>
    expect(useSplitPanesStore.getState().splits.map(panesOf)).toEqual([[refs[1], refs[2]]]),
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

const grid = () => document.querySelector<HTMLElement>("[data-split-grid]")!;
const paneBox = (ref: ScopedThreadRef) =>
  document.querySelector(`[data-split-slot="${scopedThreadKey(ref)}"]`)!.getBoundingClientRect();
const savedRoot = () => useSplitPanesStore.getState().splits[0]?.root;
const savedWeights = () => {
  const root = savedRoot();
  return root?.kind === "branch" ? root.children.map((child) => child.weight) : [];
};
/** The saved layout as text: `a | (b / c)` is a beside a column of b over c. */
const layout = (node: PaneNode | undefined = savedRoot()): string =>
  node === undefined
    ? "none"
    : node.kind === "leaf"
      ? node.ref.threadId.split("-").at(-1)!
      : node.children
          .map((child) =>
            child.node.kind === "leaf" ? layout(child.node) : `(${layout(child.node)})`,
          )
          .join(node.axis === "row" ? " | " : " / ");

interface Point {
  readonly x: number;
  readonly y: number;
}
const mouse = (
  type: "mouseMoved" | "mousePressed" | "mouseReleased",
  at: Point,
  held: boolean,
  clickCount = 1,
) =>
  cdp().send("Input.dispatchMouseEvent", {
    type,
    ...at,
    ...(held || type === "mouseReleased" ? { button: "left" } : {}),
    ...(held ? { buttons: 1 } : {}),
    ...(type === "mouseMoved" ? {} : { clickCount }),
  });
const move = (at: Point, held: boolean) => mouse("mouseMoved", at, held);
const press = async (at: Point) => {
  await move(at, false);
  await mouse("mousePressed", at, true);
};
const release = (at: Point) => mouse("mouseReleased", at, false);

it("resizing keeps a pane drawn at its floor from a narrower saved ratio, and reset needs room", async () => {
  const [a, b, c] = ["thread-floor-a", "thread-floor-b", "thread-floor-c"].map((id) =>
    threadWithHistory(id, 1),
  ) as [ReturnType<typeof threadWithHistory>, ...ReturnType<typeof threadWithHistory>[]];
  const refs = [a, b!, c!].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  using _style = useAppCss();
  await using _app = await openSplit([a, b!, c!], rowOf(refs), refs[0]!, [1600, 900]);
  await expect.element(page.getByText(`Answer 0 for ${c!.id}.`)).toBeVisible();
  // Saved on a wider row: C's share is below what this row needs for 320px.
  const weights = [0.5, 0.32, 0.18];
  saveSplit({
    kind: "branch",
    axis: "row",
    children: refs.map((ref, i) => ({ weight: weights[i]!, node: leaf(ref) })),
  });
  const separators = () =>
    document.querySelectorAll<HTMLElement>('[role="separator"][aria-label="Resize panes"]');
  const width = grid().getBoundingClientRect().width;
  expect(0.18 * width).toBeLessThan(320);
  expect(3 * 320).toBeLessThan(width);
  // The row draws C at its 320px floor, wider than its saved share.
  const paneC = () => paneBox(refs[2]!);
  await vi.waitFor(() => expect(paneC().width).toBeCloseTo(320, -1));

  // A keyboard step on the A/B divider saves C at its floor, not at the 0.18 it was saved at.
  pressOn(separators()[0]!, { key: "ArrowRight" });
  await vi.waitFor(() => expect(savedWeights()[2]).toBeGreaterThanOrEqual(320 / width - 0.005));

  // Too narrow for three 320px panes: double-click reset leaves the saved ratios alone.
  await page.viewport(900, 800);
  await vi.waitFor(() =>
    expect(grid().parentElement!.getBoundingClientRect().width).toBeLessThan(960),
  );
  await vi.waitFor(() => expect(grid().getBoundingClientRect().width).toBe(960));
  const before = savedWeights();
  // React handles the event, and the store write it would make, synchronously.
  separators()[0]!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  expect(savedWeights()).toEqual(before);
});

it.each([
  { axis: "row", extent: "width", floor: 320 },
  { axis: "column", extent: "height", floor: 240 },
] as const)(
  "dragging a $axis divider stops at a $extent the pane can draw and saves once, on release",
  async ({ axis, extent, floor }) => {
    const a = threadWithHistory(`thread-drag-${axis}-a`, 1);
    const b = threadWithHistory(`thread-drag-${axis}-b`, 1);
    const refs = [a, b].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
    using _style = useAppCss();
    await using _app = await openSplit([a, b], branch(axis, refs.map(leaf)), refs[0]!, [1200, 900]);
    await expect.element(page.getByText(`Answer 0 for ${b.id}.`)).toBeVisible();
    const total = grid().getBoundingClientRect()[extent];
    const before = savedWeights();
    const box = document
      .querySelector('[role="separator"][aria-label="Resize panes"]')!
      .getBoundingClientRect();
    const start = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    let writes = 0;
    using _writes = { [Symbol.dispose]: useSplitPanesStore.subscribe(() => (writes += 1)) };
    const end = axis === "row" ? { ...start, x: start.x - 600 } : { ...start, y: 20 };

    await press(start);
    await move({ x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }, true);
    await move(end, true);
    // Mid-drag the panes follow the pointer, but nothing is saved yet.
    await vi.waitFor(() => expect(paneBox(refs[0]!)[extent]).toBeLessThan(total / 2 - 50));
    expect(savedWeights()).toEqual(before);
    await release(end);

    // The pane stopped at its floor, and the saved weight is the one on screen.
    await vi.waitFor(() => expect(savedWeights()[0]).toBeCloseTo(floor / total, 2));
    expect(paneBox(refs[0]!)[extent]).toBeCloseTo(floor, -1);
    expect(writes).toBe(1);
  },
);

it("a resize saves only its own row or column, and not onto a split that changed meanwhile", async () => {
  const [a, b, c] = ["a", "b", "c"].map((id) => threadWithHistory(`thread-branch-${id}`, 1));
  const refs = [a!, b!, c!].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  using _style = useAppCss();
  // A is saved at a tenth of the width, which this window raises to its floor.
  const root: PaneNode = {
    kind: "branch",
    axis: "row",
    children: [
      { weight: 0.1, node: leaf(refs[0]!) },
      { weight: 0.9, node: branch("column", [leaf(refs[1]!), leaf(refs[2]!)]) },
    ],
  };
  await using _app = await openSplit([a!, b!, c!], root, refs[0]!, [1400, 900]);
  await expect.element(page.getByText(`Answer 0 for ${c!.id}.`)).toBeVisible();
  await vi.waitFor(() => expect(paneBox(refs[0]!).width).toBeCloseTo(320, -1));
  const across = () =>
    document.querySelector<HTMLElement>('[role="separator"][aria-orientation="horizontal"]')!;

  pressOn(across(), { key: "ArrowDown" });
  await vi.waitFor(() => expect(paneBox(refs[1]!).height).toBeGreaterThan(455));
  expect(savedWeights()).toEqual([0.1, 0.9]);

  const start = centerOf(across());
  await press(start);
  await move({ ...start, y: start.y - 80 }, true);
  await vi.waitFor(() => expect(paneBox(refs[1]!).height).toBeLessThan(400));
  useSplitPanesStore.getState().removeThread(refs[2]!);
  await release({ ...start, y: start.y - 80 });
  await vi.waitFor(() =>
    expect(document.querySelector('[aria-orientation="horizontal"]')).toBeNull(),
  );
  expect(layout()).toBe("a | b");

  // The divider is still there when only a later pane leaves: the rest stop following the drag.
  saveSplit(rowOf(refs));
  await vi.waitFor(() => expect(paneBox(refs[2]!).width).toBeGreaterThan(0));
  const first = centerOf(document.querySelector('[role="separator"]')!);
  await press(first);
  await move({ ...first, x: first.x + 20 }, true);
  useSplitPanesStore.getState().removeThread(refs[2]!);
  await vi.waitFor(() => expect(document.querySelectorAll('[role="separator"]')).toHaveLength(1));
  await move({ ...first, x: first.x + 40 }, true);
  await vi.waitFor(() =>
    expect(paneBox(refs[1]!).right).toBeCloseTo(grid().getBoundingClientRect().right, 0),
  );
  await release({ ...first, x: first.x + 40 });
  expect(savedWeights()).toEqual([0.5, 0.5]);
});

const routedId = (app: { readonly router: ReturnType<typeof getRouter> }) =>
  app.router.history.location.pathname.split("/").at(-1);
const slotOf = (ref: ScopedThreadRef) =>
  document.querySelector<HTMLElement>(`[data-split-slot="${scopedThreadKey(ref)}"]`)!;
const click = async (at: Point) => {
  await press(at);
  await release(at);
};
const paneButton = (pane: ParentNode, label: string) =>
  pane.querySelector<HTMLElement>(`button[aria-label="${label}"]`);

it("a click in a pane focuses it and keeps both scroll positions; a control or a selection does not", async () => {
  const a = threadWithHistory("thread-click-a", 12);
  const b = threadWithHistory("thread-click-b", 12);
  const refs = [a, b].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  const [refA, refB] = [refs[0]!, refs[1]!];
  using _style = useAppCss();
  await using app = await openSplit([a, b], rowOf(refs), refA);
  await expect.element(page.getByText(`Answer 11 for ${b.id}.`)).toBeVisible();
  await expect.element(page.getByText(`Answer 11 for ${a.id}.`)).toBeVisible();
  const answer = (ref: ScopedThreadRef, n: number) =>
    [...slotOf(ref).querySelectorAll("p")].find(
      (node) => node.textContent === `Answer ${n} for ${ref.threadId}.`,
    );
  const tops = () =>
    refs.map((ref) => Math.round(answer(ref, 8)?.getBoundingClientRect().top ?? -1));
  for (const ref of refs) {
    const box = paneBox(ref);
    await cdp().send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x: box.left + box.width / 2,
      y: 400,
      deltaX: 0,
      deltaY: -900,
    });
  }
  let last: number[] = [];
  await vi.waitFor(
    () => {
      const previous = last;
      last = tops();
      expect(last.every((top) => top > 0)).toBe(true);
      expect(last).toEqual(previous);
    },
    { interval: 150, timeout: 5000 },
  );
  const before = last;

  // Selecting text in the other pane, or pressing one of its controls, leaves the focus.
  const words = answer(refB, 8)!.getBoundingClientRect();
  await press({ x: words.left + 2, y: words.top + words.height / 2 });
  await move({ x: words.left + 90, y: words.top + words.height / 2 }, true);
  await release({ x: words.left + 90, y: words.top + words.height / 2 });
  expect(window.getSelection()?.toString()).not.toBe("");
  expect(routedId(app)).toBe(a.id);
  window.getSelection()?.removeAllRanges();
  const control = slotOf(refB).querySelector('[data-chat-composer-form="true"] button')!;
  await click(centerOf(control));
  expect(routedId(app)).toBe(a.id);
  await userEvent.keyboard("{Escape}");

  // Empty space under an answer.
  await click({ x: words.left + 200, y: words.bottom + 6 });
  await vi.waitFor(() => expect(routedId(app)).toBe(b.id));
  await vi.waitFor(() => expect(tops()).toEqual(before));
  expect(slotOf(refB).contains(document.activeElement)).toBe(true);
});

it("a click in another pane's composer puts the caret there, and typing goes on in its draft", async () => {
  const a = threadWithHistory("thread-caret-a", 1);
  const b = threadWithHistory("thread-caret-b", 1);
  const refs = [a, b].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  const refB = refs[1]!;
  using _style = useAppCss();
  await using app = await openSplit([a, b], rowOf(refs), refs[0]!);
  await expect.element(page.getByText(`Answer 0 for ${b.id}.`)).toBeVisible();
  await typeInto(b.id, "start end");
  await vi.waitFor(() => expect(readComposerDraftPrompt(refB)).toContain("start end"));

  // Upstream focuses an open terminal when its thread takes the route; the click comes first.
  useTerminalUiStateStore.getState().setTerminalOpen(refB, true);

  const text = document.createTreeWalker(editorIn(b.id)!, NodeFilter.SHOW_TEXT).nextNode() as Text;
  const range = document.createRange();
  range.setStart(text, 5);
  range.collapse(true);
  const at = range.getBoundingClientRect();
  await click({ x: at.left, y: at.top + at.height / 2 });
  await vi.waitFor(() => expect(routedId(app)).toBe(b.id));
  await vi.waitFor(() => {
    const selection = window.getSelection();
    expect(slotOf(refB).contains(selection?.anchorNode ?? null)).toBe(true);
    expect(selection?.anchorOffset).toBe(5);
  });
  await cdp().send("Input.insertText", { text: "ed" });
  await vi.waitFor(() => expect(readComposerDraftPrompt(refB)).toContain("started end"));
});

it("a button on a chip in another pane's composer keeps its click, and its popover stays open", async () => {
  const a = threadWithHistory("thread-chip-a", 1);
  const b = threadWithHistory("thread-chip-b", 1);
  const refs = [a, b].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  using _style = useAppCss();
  useComposerDraftStore.getState().setPrompt(
    refs[1]!,
    `See ${serializeAssistantCitation({
      version: 1,
      environmentId: ENVIRONMENT_ID,
      threadId: b.id,
      messageId: MessageId.make("message-1"),
      start: 0,
      end: 6,
      text: "Answer",
      prefix: "",
      suffix: "",
    })} `,
  );
  await using app = await openSplit([a, b], rowOf(refs), refs[0]!);
  const button = () =>
    slotOf(refs[1]!).querySelector<HTMLElement>("[data-citation-comment-trigger]");
  await vi.waitFor(() => expect(button()).not.toBeNull());
  await click(centerOf(button()!));
  await vi.waitFor(() => expect(button()!.getAttribute("aria-expanded")).toBe("true"));
  expect(routedId(app)).toBe(a.id);
});

it("double-clicking a word in another pane focuses the pane and selects the word", async () => {
  const a = threadWithHistory("thread-word-a", 1);
  const b = threadWithHistory("thread-word-b", 1);
  const refs = [a, b].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  using _style = useAppCss();
  await using app = await openSplit([a, b], rowOf(refs), refs[0]!);
  const answer = page.getByText(`Answer 0 for ${b.id}.`);
  await expect.element(answer).toBeVisible();
  const box = answer.element().getBoundingClientRect();
  const at = { x: box.left + 12, y: box.top + box.height / 2 };
  await click(at);
  await mouse("mousePressed", at, true, 2);
  await mouse("mouseReleased", at, false, 2);
  await vi.waitFor(() => expect(routedId(app)).toBe(b.id));
  expect(window.getSelection()?.toString()).toBe("Answer");
});

it("a pane expands over the grid and goes back to it, or closes the other panes", async () => {
  const threads = ["a", "b", "c"].map((name) => threadWithHistory(`thread-expand-${name}`, 1));
  const refs = threads.map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  const [refA, refB, refC] = [refs[0]!, refs[1]!, refs[2]!];
  using _style = useAppCss();
  await using app = await openSplit(
    threads,
    branch("row", [leaf(refA), branch("column", [leaf(refB), leaf(refC)])]),
    refA,
  );
  await expect.element(page.getByText(`Answer 0 for ${refB.threadId}.`)).toBeVisible();
  const atRest = [refA, refB, refC].map((ref) => paneBox(ref).toJSON());
  const alone = () => expect(document.querySelector("[data-split-grid]")).toBeNull();
  const showsGrid = () => expect(document.querySelector("[data-split-grid]")).not.toBeNull();

  // Another pane: it takes the route and the whole area, and the layout stays saved.
  await userEvent.click(paneButton(slotOf(refB), "Expand pane")!);
  await vi.waitFor(alone);
  expect(routedId(app)).toBe(refB.threadId);
  expect(layout()).toBe("a | (b / c)");
  const editor = document.querySelector('[data-testid="composer-editor"]')!;

  await userEvent.click(paneButton(document, "Back to grid")!);
  await vi.waitFor(showsGrid);
  await vi.waitFor(() =>
    expect([refA, refB, refC].map((ref) => paneBox(ref).toJSON())).toEqual(atRest),
  );
  expect(editor.isConnected).toBe(true);
  expect(slotOf(refB).contains(editor)).toBe(true);

  // Opening another of its threads shows the grid, and coming back does not expand again.
  await userEvent.click(paneButton(slotOf(refB), "Expand pane")!);
  await vi.waitFor(alone);
  await userEvent.click(sidebarRow(refC)!);
  await vi.waitFor(showsGrid);
  await userEvent.click(sidebarRow(refB)!);
  await vi.waitFor(() => expect(routedId(app)).toBe(refB.threadId));
  showsGrid();

  // Closing the focused pane goes on to another one, and leaves the rest as they are.
  const editorA = editorIn(refA.threadId);
  await userEvent.click(paneButton(slotOf(refB), "Close pane")!);
  await vi.waitFor(() => expect(layout()).toBe("a | c"));
  await vi.waitFor(() => expect(routedId(app)).toBe(refC.threadId));
  expect(editorA!.isConnected).toBe(true);

  await userEvent.click(paneButton(slotOf(refC), "Expand pane")!);
  await vi.waitFor(alone);
  await userEvent.click(paneButton(document, "Close other panes")!);
  await vi.waitFor(() => expect(paneButton(document, "Close other panes")).toBeNull());
  expect(layout()).toBe("none");
  expect(routedId(app)).toBe(refC.threadId);
  alone();
});

it("a thread dropped on an expanded pane lands beside it in the grid", async () => {
  const threads = ["a", "b", "c"].map((name) => threadWithHistory(`thread-exdrop-${name}`, 1));
  const refs = threads.map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  const [refA, refB, refC] = [refs[0]!, refs[1]!, refs[2]!];
  using _style = useAppCss();
  await using _app = await openSplit(threads, rowOf([refA, refB]), refB);
  const inGrid = paneBox(refB);
  const composerInGrid = centerOf(composerOf(refB));
  await userEvent.click(paneButton(slotOf(refB), "Expand pane")!);
  const alone = () => expect(document.querySelector("[data-split-grid]")).toBeNull();
  await vi.waitFor(alone);

  // The grid is back for the drag: attached as context, the thread leaves the pane expanded.
  await dragRow(refC, () => composerInGrid, "context");
  await vi.waitFor(alone);
  expect(layout()).toBe("a | b");

  const overB = () => ({ x: inGrid.left + inGrid.width / 2, y: 120 });
  await dragRow(refC, overB, "Split up");
  await vi.waitFor(() => expect(layout()).toBe("a | (c / b)"));
  expect(document.querySelector("[data-split-grid]")).not.toBeNull();
});

it("in a grid the details card stays away until its button opens it; expanded, it is back", async () => {
  const a = threadWithHistory("thread-card-a", 1);
  const b = threadWithHistory("thread-card-b", 1);
  const refs = [a, b].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  using _style = useAppCss();
  await using _app = await openSplit([a, b], rowOf(refs), refs[0]!, [2400, 1000]);
  await expect.element(page.getByText(`Answer 0 for ${b.id}.`)).toBeVisible();
  const card = () => document.querySelector("[data-thread-details-card]");
  const toggle = () => paneButton(slotOf(refs[0]!), "Toggle thread details panel")!;
  expect(card()).toBeNull();
  await userEvent.click(toggle());
  await vi.waitFor(() => expect(card()).not.toBeNull());
  await userEvent.click(toggle());
  await vi.waitFor(() => expect(card()).toBeNull());

  await userEvent.click(paneButton(slotOf(refs[0]!), "Expand pane")!);
  await vi.waitFor(() => expect(card()).not.toBeNull());
  await userEvent.click(paneButton(document, "Back to grid")!);
  await vi.waitFor(() => expect(card()).toBeNull());
});

it("a right-panel shortcut pressed in a secondary pane focuses that pane and acts on its thread", async () => {
  const a = threadWithHistory("thread-keys-a", 1);
  const b = threadWithHistory("thread-keys-b", 1);
  const refs = [a, b].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  await using app = await openSplit([a, b], rowOf(refs), refs[0]!);
  using _panels = { [Symbol.dispose]: () => useRightPanelStore.setState({ byThreadKey: {} }) };
  await expect.element(page.getByText(`Answer 0 for ${b.id}.`)).toBeVisible();
  const isOpen = (ref: ScopedThreadRef) =>
    useRightPanelStore.getState().byThreadKey[scopedThreadKey(ref)]?.isOpen === true;
  const openBefore = isOpen(refs[0]!);

  editorIn(b.id)!.focus();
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
  await using app = await openSplit([a, b], rowOf(refs), refs[0]!, [1600, 900], { keybindings });
  using _panels = { [Symbol.dispose]: () => useRightPanelStore.setState({ byThreadKey: {} }) };
  await expect.element(page.getByText(`Answer 0 for ${b.id}.`)).toBeVisible();
  const isOpen = (ref: ScopedThreadRef) =>
    useRightPanelStore.getState().byThreadKey[scopedThreadKey(ref)]?.isOpen === true;
  expect(isOpen(refs[1]!)).toBe(false);

  editorIn(b.id)!.focus();
  pressOn(editorIn(b.id)!, { key: "b", code: "KeyB", altKey: true, ...mod() });

  await vi.waitFor(() =>
    expect(app.router.history.location.pathname).toBe(`/${ENVIRONMENT_ID}/${b.id}`),
  );
  await vi.waitFor(() => expect(isOpen(refs[1]!)).toBe(true));
});

const sidebarRow = (ref: ScopedThreadRef) =>
  document.querySelector<HTMLElement>(`[data-sidebar-row="${scopedThreadKey(ref)}"]`);

/**
 * Drags from `from` with real mouse input to where `to` says, and releases once the screen says the
 * drop would do `expected`: a preview label, or "context" for a composer marked as the target.
 * `releaseAt` releases somewhere else, with no move there first.
 */
async function drag(from: Point, to: () => Point, expected: string, releaseAt?: () => Point) {
  await press(from);
  await move({ x: from.x + 12, y: from.y }, true);
  const end = to();
  await move(end, true);
  await vi.waitFor(() => {
    const label = document.querySelector("[data-split-drop-preview]")?.textContent;
    const composer = document.querySelector(
      '[data-chat-composer-form="true"][data-thread-context-over="true"]',
    );
    expect(label ?? (composer ? "context" : "nothing")).toBe(expected);
  });
  await release(releaseAt?.() ?? end);
  await vi.waitFor(() => expect(document.querySelector("[data-split-drop-overlay]")).toBeNull());
}

async function dragRow(
  ref: ScopedThreadRef,
  to: () => Point,
  expected: string,
  releaseAt?: () => Point,
) {
  await vi.waitFor(() => expect(sidebarRow(ref)).not.toBeNull());
  const box = sidebarRow(ref)!.getBoundingClientRect();
  await drag({ x: box.left + 60, y: box.top + box.height / 2 }, to, expected, releaseAt);
}

const centerOf = (element: Element): Point => {
  const box = element.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
};
const composerOf = (ref: ScopedThreadRef) =>
  document.querySelector(
    `[data-split-slot="${scopedThreadKey(ref)}"] [data-chat-composer-form="true"]`,
  )!;

it("a thread alone on screen splits toward the edge nearest the drop; its composer takes context", async () => {
  const a = threadWithHistory("thread-drop-a", 1);
  const b = threadWithHistory("thread-drop-b", 1);
  const refs = [a, b].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  using _style = useAppCss();
  await using _app = await openSplit([a, b], null, refs[0]!, [1400, 900]);
  await expect.element(page.getByText(`Answer 0 for ${a.id}.`)).toBeVisible();
  const main = () => document.querySelector('[data-slot="sidebar-inset"]')!.getBoundingClientRect();
  const composer = () => document.querySelector('[data-chat-composer-form="true"]')!;

  await dragRow(refs[1]!, () => centerOf(composer()), "context");
  expect(layout()).toBe("none");
  await vi.waitFor(() => expect(composer().textContent).toContain(b.title));

  // Opening and closing a split around the chat keeps the very same editor, with its selection.
  const editor = composer().querySelector('[data-testid="composer-editor"]');
  expect(editor).not.toBeNull();
  const middle = () => main().left + main().width / 2;
  const cases: ReadonlyArray<readonly [string, () => Point, string]> = [
    // 60px past the sidebar is enough.
    ["Split left", () => ({ x: main().left + 60, y: 400 }), "b | a"],
    ["Split right", () => ({ x: main().right - 200, y: 400 }), "a | b"],
    ["Split up", () => ({ x: middle(), y: 120 }), "b / a"],
    [
      "Split down",
      () => ({ x: middle(), y: composer().getBoundingClientRect().top - 60 }),
      "a / b",
    ],
  ];
  for (const [label, to, result] of cases) {
    await dragRow(refs[1]!, to, label);
    await vi.waitFor(() => expect(layout()).toBe(result));
    await expect.element(page.getByText(`Answer 0 for ${b.id}.`)).toBeVisible();
    expect(editor!.isConnected).toBe(true);
    useSplitPanesStore.setState({ splits: [] });
    await vi.waitFor(() => expect(document.querySelector("[data-split-grid]")).toBeNull());
    expect(editor!.isConnected).toBe(true);
  }
});

it("in a split, a drop halves the pane, adds a full row at the very edge, or shows there", async () => {
  const [a, b, c, d] = ["a", "b", "c", "d"].map((id) => threadWithHistory(`thread-grid-${id}`, 1));
  const refs = [a!, b!, c!, d!].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  const [refA, refB, refC, refD] = refs as [
    ScopedThreadRef,
    ScopedThreadRef,
    ScopedThreadRef,
    ScopedThreadRef,
  ];
  using _style = useAppCss();
  await using app = await openSplit([a!, b!, c!, d!], rowOf([refA, refB]), refA, [1800, 1200]);
  await expect.element(page.getByText(`Answer 0 for ${b!.id}.`)).toBeVisible();
  const above = (ref: ScopedThreadRef, px: number) => () => ({
    x: centerOf(composerOf(ref)).x,
    y: composerOf(ref).getBoundingClientRect().top - px,
  });

  // Over another pane's composer the thread attaches there.
  await dragRow(refC, () => centerOf(composerOf(refB)), "context");
  await vi.waitFor(() => expect(composerOf(refB).textContent).toContain(c!.title));
  expect(layout()).toBe("a | b");

  // Aimed at A's composer but released over B: the drop goes by where it was released.
  await dragRow(refC, () => centerOf(composerOf(refA)), "context", above(refB, 100));
  await vi.waitFor(() => expect(layout()).toBe("a | (b / c)"));
  await expect.element(page.getByText(`Answer 0 for ${c!.id}.`)).toBeVisible();

  await dragRow(refD, above(refC, 10), "New row");
  await vi.waitFor(() => expect(layout()).toBe("(a | (b / c)) / d"));
  expect(paneBox(refD).width).toBeCloseTo(grid().getBoundingClientRect().width, 0);
  // Only a header along the window's top edge drags the window.
  const headerRegion = (ref: ScopedThreadRef) =>
    getComputedStyle(
      document.querySelector(`[data-split-slot="${scopedThreadKey(ref)}"] .drag-region`)!,
    ).getPropertyValue("-webkit-app-region");
  expect([refB, refC, refD].map(headerRegion)).toEqual(["drag", "none", "none"]);

  // A pane already open moves, dragged by its title; the pane it leaves closes up.
  const title = document.querySelector(`[data-split-pane="${scopedThreadKey(refC)}"] button`)!;
  const left = () => {
    const box = paneBox(refA);
    // One band in: a column of this row. At the very edge it would be as tall as the whole grid.
    return { x: box.left + 45, y: box.top + box.height / 2 };
  };
  await drag(
    { ...centerOf(title), x: title.getBoundingClientRect().left + 20 },
    left,
    "New column",
  );
  await vi.waitFor(() => expect(layout()).toBe("(c | a | b) / d"));
  expect(app.router.history.location.pathname).toBe(`/${ENVIRONMENT_ID}/${a!.id}`);

  // The middle of a pane swaps two open threads.
  const middle = (ref: ScopedThreadRef) => () => {
    const box = paneBox(ref);
    return {
      x: box.left + box.width / 2,
      y: (box.top + composerOf(ref).getBoundingClientRect().top) / 2,
    };
  };
  await dragRow(refD, middle(refB), "Show here");
  await vi.waitFor(() => expect(layout()).toBe("(c | a | d) / b"));

  // The focused pane moves by the grip over its header.
  await drag(
    centerOf(document.querySelector("[data-split-grip]")!),
    above(refB, 100),
    "Split down",
  );
  await vi.waitFor(() => expect(layout()).toBe("(c | d) / b / a"));
  expect(app.router.history.location.pathname).toBe(`/${ENVIRONMENT_ID}/${a!.id}`);
});

it("Option-click opens a sidebar thread in half the pane on screen; a plain click still navigates", async () => {
  const [a, b, c] = ["a", "b", "c"].map((id) => threadWithHistory(`thread-alt-${id}`, 1));
  const refs = [a!, b!, c!].map((thread) => scopeThreadRef(ENVIRONMENT_ID, thread.id));
  using _style = useAppCss();
  await using app = await openSplit([a!, b!, c!], null, refs[0]!);
  await expect.element(page.getByText(`Answer 0 for ${a!.id}.`)).toBeVisible();
  await vi.waitFor(() => expect(sidebarRow(refs[1]!)).not.toBeNull());

  await userEvent.click(sidebarRow(refs[1]!)!, { modifiers: ["Alt"] });
  await vi.waitFor(() => expect(layout()).toBe("a | b"));
  expect(app.router.history.location.pathname).toBe(`/${ENVIRONMENT_ID}/${a!.id}`);
  await vi.waitFor(() => expect(embeddedPane(b!.id)).not.toBeNull());

  // A's pane is now taller than it is wide, so the next one goes below it.
  await userEvent.click(sidebarRow(refs[2]!)!, { modifiers: ["Alt"] });
  await vi.waitFor(() => expect(layout()).toBe("(a / c) | b"));

  // Already in the split: the click is the sidebar's, which focuses B's pane.
  await userEvent.click(sidebarRow(refs[1]!)!, { modifiers: ["Alt"] });
  await vi.waitFor(() =>
    expect(app.router.history.location.pathname).toBe(`/${ENVIRONMENT_ID}/${b!.id}`),
  );
  expect(layout()).toBe("(a / c) | b");
});
