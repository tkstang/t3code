// Custom (tkstang/space-window): a Space in its own window. See fork/features/space-window.md.
import type { ScopedThreadRef } from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { create } from "zustand";

import { useComposerDraftStore } from "./composerDraftStore";
import type { ThreadRouteTarget } from "./threadRoutes";
import {
  createPopoutContainer,
  makeNodesWithThisDocument,
  mirrorDocumentStyles,
  registerFocusedSpaceWindowReader,
  registerSpaceWindowsShowingReader,
  stylesLoaded,
  useThreadPopoutStore,
} from "./threadPopoutStore";

export interface SpaceWindow {
  readonly spaceId: string;
  /** The window's name, which is how the desktop app finds it. */
  readonly name: string;
  readonly window: Window;
  /** Where React draws the Space's sidebar and chat. */
  readonly root: HTMLElement;
  /** Where the window's menus, popovers, tooltips and dialogs mount. */
  readonly popups: HTMLElement;
  /** The chat, which `openSpaceWindow` loads before it lists the window. */
  readonly ChatView: typeof import("./components/ChatView").default;
  /** Stops mirroring this page's styles and window state into the window. */
  readonly stop: () => void;
}

/**
 * Spaces shown in their own window, drawn by this page like a thread pop-out: one fixed Space's
 * sidebar and the thread or draft opened from it. One window per Space; none is remembered or
 * restored.
 */
export const useSpaceWindowStore = create<{
  readonly windows: ReadonlyArray<SpaceWindow>;
  /** What each window shows, by Space id. Kept apart so a window's entry stays the same. */
  readonly openTargets: Readonly<Record<string, ThreadRouteTarget>>;
  /** The Space window the user last worked in; null when that is another window. */
  readonly workingSpaceId: string | null;
}>(() => ({ windows: [], openTargets: {}, workingSpaceId: null }));

// A closing window keeps its name for a moment, so each window gets a fresh one.
let openedWindows = 0;
const opening = new Set<string>();
const cancelPendingOpens = new Set<() => void>();

function findSpaceWindow(spaceId: string): SpaceWindow | undefined {
  return useSpaceWindowStore.getState().windows.find((entry) => entry.spaceId === spaceId);
}

/** The Space window that has the keyboard, if one does. */
export function focusedSpaceWindow(): SpaceWindow | undefined {
  return useSpaceWindowStore.getState().windows.find((entry) => entry.window.document.hasFocus());
}

/** The Space window the user last worked in, if that is one. */
export function workingSpaceWindow(): SpaceWindow | undefined {
  const { windows, workingSpaceId } = useSpaceWindowStore.getState();
  return windows.find((entry) => entry.spaceId === workingSpaceId);
}

// The clipboard of the window with the keyboard, which `focusedClipboard` serves.
registerFocusedSpaceWindowReader(() => focusedSpaceWindow()?.window);
registerSpaceWindowsShowingReader((threadRef) => {
  const { windows, openTargets } = useSpaceWindowStore.getState();
  return windows.flatMap((entry) => {
    const shown = readShownThreadRef(openTargets[entry.spaceId] ?? null);
    return shown !== null &&
      shown.environmentId === threadRef.environmentId &&
      shown.threadId === threadRef.threadId
      ? [entry.window]
      : [];
  });
});

/** Raises the Space's window, and says whether it has one. */
export function revealSpaceWindow(spaceId: string): boolean {
  const entry = findSpaceWindow(spaceId);
  if (entry) void window.desktopBridge?.revealThreadPopout(entry.name);
  return entry !== undefined;
}

// The Space each window router belongs to.
const spaceWindowRouters = new WeakMap<object, string>();

export function registerSpaceWindowRouter(router: object, spaceId: string): void {
  spaceWindowRouters.set(router, spaceId);
}

/** A sent draft stands for the thread it became, as the main window's draft route redirects. */
function sentDraftTarget(target: ThreadRouteTarget, sentTo: ScopedThreadRef | null) {
  return sentTo === null ? target : ({ kind: "server", threadRef: sentTo } as const);
}

function readSentTo(target: ThreadRouteTarget | null | undefined): ScopedThreadRef | null {
  if (target?.kind !== "draft") return null;
  const drafts = useComposerDraftStore.getState();
  return drafts.getDraftSession(target.draftId) === null
    ? drafts.getPromotedDraftRedirect(target.draftId)
    : null;
}

/** The thread a window's open item shows: a draft's own until sent, then the one it became. */
function readShownThreadRef(target: ThreadRouteTarget | null): ScopedThreadRef | null {
  if (target === null) return null;
  if (target.kind === "server") return target.threadRef;
  const session = useComposerDraftStore.getState().getDraftSession(target.draftId);
  return session === null
    ? readSentTo(target)
    : { environmentId: session.environmentId, threadId: session.threadId };
}

/**
 * What the Space window `router` belongs to shows, which stands in for its route; undefined for
 * any other router. Its `state` is still the main window's.
 */
export function readSpaceWindowRouteTarget(router: object): ThreadRouteTarget | null | undefined {
  const spaceId = spaceWindowRouters.get(router);
  if (spaceId === undefined) return undefined;
  const target = useSpaceWindowStore.getState().openTargets[spaceId] ?? null;
  return target === null ? null : sentDraftTarget(target, readSentTo(target));
}

/** `readSpaceWindowRouteTarget` for render. */
export function useSpaceWindowRouteTarget(router: object): ThreadRouteTarget | null | undefined {
  const spaceId = spaceWindowRouters.get(router);
  const target = useSpaceWindowStore((state) =>
    spaceId === undefined ? undefined : (state.openTargets[spaceId] ?? null),
  );
  const draftId = target?.kind === "draft" ? target.draftId : null;
  const sentTo = useComposerDraftStore((store) =>
    draftId !== null && store.getDraftSession(draftId) === null
      ? store.getPromotedDraftRedirect(draftId)
      : null,
  );
  return target == null ? target : sentDraftTarget(target, sentTo);
}

/**
 * Calls `onLeave` once the Space window `router` belongs to opens something else, which is the
 * window's history; undefined for any other router.
 */
export function watchSpaceWindowRoute(router: object, onLeave: () => void) {
  const spaceId = spaceWindowRouters.get(router);
  if (spaceId === undefined) return undefined;
  const opened = useSpaceWindowStore.getState().openTargets[spaceId];
  return useSpaceWindowStore.subscribe((state) => {
    if (state.openTargets[spaceId] !== opened) onLeave();
  });
}

/** Shows `target` in the Space window `router` belongs to; false for any other router. */
export function setSpaceWindowRouteTarget(router: object, target: ThreadRouteTarget | null) {
  const spaceId = spaceWindowRouters.get(router);
  if (spaceId === undefined) return false;
  setSpaceWindowTarget(spaceId, target);
  return true;
}

/** Shows the thread or draft in the Space's window; null shows the empty state. */
export function setSpaceWindowTarget(spaceId: string, target: ThreadRouteTarget | null): void {
  if (findSpaceWindow(spaceId) === undefined) return;
  useSpaceWindowStore.setState((state) => {
    const { [spaceId]: _previous, ...rest } = state.openTargets;
    return { openTargets: target === null ? rest : { ...rest, [spaceId]: target } };
  });
}

// The working window is one of three kinds: the main window, a thread pop-out or a Space window.
// Focus in either of the others clears this store's claim; focus here clears the pop-outs'.
let watchingOtherWindows = false;
function watchOtherWindows(): void {
  if (watchingOtherWindows) return;
  watchingOtherWindows = true;
  window.addEventListener("focus", () => useSpaceWindowStore.setState({ workingSpaceId: null }));
  useThreadPopoutStore.subscribe((state) => {
    if (state.workingKey === null || useSpaceWindowStore.getState().workingSpaceId === null) return;
    useSpaceWindowStore.setState({ workingSpaceId: null });
  });
}

function markWorking(spaceId: string): void {
  if (useThreadPopoutStore.getState().workingKey !== null) {
    useThreadPopoutStore.setState({ workingKey: null });
  }
  useSpaceWindowStore.setState({ workingSpaceId: spaceId });
}

const MACOS_WINDOW_BUTTONS_INSET = "var(--desktop-window-controls-inset, 90px)";

/**
 * Leaves room for the macOS window buttons at the sidebar's top left, as the main window's layout
 * does, except in full screen. The desktop app reports a pop-out's full screen state by name.
 */
function trackWindowControlsInset(child: Document, name: string): () => void {
  if (!isMacPlatform(navigator.platform)) return () => {};
  const setInset = (fullscreen: boolean) =>
    child.body.style.setProperty(
      "--workspace-controls-left",
      fullscreen ? "0px" : MACOS_WINDOW_BUTTONS_INSET,
    );
  setInset(false);
  const onChange = window.desktopBridge?.onWindowFullscreenStateChange;
  if (typeof onChange !== "function") return () => {};
  return onChange(setInset, name);
}

/**
 * Opens the Space in its own window, or raises the one it already has. False when the window
 * could not be made. `loadChat` imports the chat, as `openThreadPopout`'s caller does.
 */
export async function openSpaceWindow(
  spaceId: string,
  loadChat: () => Promise<typeof import("./components/threadPopoutChat")>,
): Promise<boolean> {
  if (revealSpaceWindow(spaceId)) return true;
  if (opening.has(spaceId)) return true;
  opening.add(spaceId);
  let cancelled = false;
  let pending: { readonly window: Window; readonly stop: () => void } | null = null;
  const cancel = () => {
    cancelled = true;
    pending?.window.close();
  };
  cancelPendingOpens.add(cancel);
  try {
    openedWindows += 1;
    const name = `t3-space-window:${openedWindows}`;
    await window.desktopBridge?.allowThreadPopout(name);
    if (cancelled) return true;
    const child = window.open("about:blank", name, "popup");
    if (child === null) return false;
    makeNodesWithThisDocument(child.document);
    const stopMirroringStyles = mirrorDocumentStyles(child.document);
    // Subscribes in the same task as `window.open`, ahead of the desktop app's first report.
    const stopTrackingInset = trackWindowControlsInset(child.document, name);
    const stop = () => {
      stopMirroringStyles();
      stopTrackingInset();
    };
    pending = { window: child, stop };
    const closed = new Promise<"closed">((resolve) => {
      child.addEventListener("pagehide", () => resolve("closed"), { once: true });
    });
    const ready = await Promise.race([
      Promise.all([loadChat(), stylesLoaded(child.document)]),
      closed,
    ]);
    if (ready === "closed" || cancelled || child.closed) return true;
    ready[0].ensurePierreIconSprite(child.document);
    const entry: SpaceWindow = {
      spaceId,
      name,
      window: child,
      root: createPopoutContainer(child.document),
      popups: createPopoutContainer(child.document),
      ChatView: ready[0].ChatView,
      stop,
    };
    child.addEventListener("pagehide", () => closeSpaceWindow(spaceId));
    watchOtherWindows();
    child.addEventListener("focus", () => markWorking(spaceId));
    useSpaceWindowStore.setState((state) => ({ windows: [...state.windows, entry] }));
    if (child.document.hasFocus()) markWorking(spaceId);
    pending = null;
    return true;
  } finally {
    pending?.stop();
    pending?.window.close();
    opening.delete(spaceId);
    cancelPendingOpens.delete(cancel);
  }
}

/** Closes the Space's window. The main window is unaffected. */
export function closeSpaceWindow(spaceId: string): void {
  const entry = findSpaceWindow(spaceId);
  if (!entry) return;
  useSpaceWindowStore.setState((state) => {
    const { [spaceId]: _target, ...openTargets } = state.openTargets;
    return {
      windows: state.windows.filter((candidate) => candidate !== entry),
      openTargets,
      workingSpaceId: state.workingSpaceId === spaceId ? null : state.workingSpaceId,
    };
  });
  entry.stop();
  entry.window.close();
}

/** Closes every Space window, and stops any still opening. */
export function closeAllSpaceWindows(): void {
  for (const cancel of cancelPendingOpens) cancel();
  for (const entry of useSpaceWindowStore.getState().windows) closeSpaceWindow(entry.spaceId);
}
