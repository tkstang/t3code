import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { KeybindingCommand, ScopedThreadRef } from "@t3tools/contracts";
import { Navigate, useNavigate } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";

import { startPaletteThreadDrag } from "../components/CommandPalette.drag";
import { useThreadContextDragActive } from "../components/chat/threadContextDrag";
import { ThreadRouteView } from "../components/ThreadRouteView";
import { sideChatShortcutOwner } from "../components/chat/useChatShortcuts";
import { toastManager } from "../components/ui/toast";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useStableCallback } from "../hooks/useStableCallback";
import { pinShortcutCommand } from "../keybindings";
import { observeResize } from "../lib/observeResize";
import { cn } from "../lib/utils";
import { registerCommands } from "../shortcuts/dispatcher";
import { readThreadShell, useQuietThreadShell } from "../state/entities";
import { buildThreadRouteParams, type ThreadRouteTarget } from "../threadRoutes";
import {
  findSplitForThread,
  panesOf,
  refsWithRoom,
  routeSurvivor,
  type SavedSplit,
} from "./splitPanes.logic";
import { SplitDivider } from "./SplitDivider";
import { SplitDropOverlay } from "./SplitDropOverlay";
import { SplitPaneControls } from "./SplitPaneControls";
import { type ComposerCaret, restoreComposerCaret, SplitSecondaryPane } from "./SplitSecondaryPane";
import { SplitLifecycleReconciler, usePaneLifecycle } from "./SplitLifecycle";
import { SPLIT_COPY } from "./copy";
import {
  fitTree,
  type FracRect,
  gridSize,
  leaf,
  type PaneNode,
  pathOf,
  previewPlacement,
  type PxSize,
  treeGeometry,
} from "./splitTree";
import { useSplitPanesStore } from "./splitPanesStore";

/**
 * Drop-in for `ThreadRouteView` in the chat layout. The route decides what shows: a routed thread
 * that belongs to a saved split shows that split with its pane focused; anything else shows exactly
 * what upstream shows. So a sidebar click on a thread in the open split focuses its pane, and a
 * click on any other thread opens its own split or its full view, with no sidebar changes.
 */
export function SplitAwareThreadRouteView(props: {
  readonly target: ThreadRouteTarget;
  readonly background: boolean;
}) {
  const { target, background } = props;
  const wide = !useMediaQuery("max-md");
  const routeRef = target.kind === "server" ? target.threadRef : null;
  const routeKey = routeRef === null ? null : scopedThreadKey(routeRef);
  const routedSplit = useSplitPanesStore((state) =>
    routeRef === null ? null : findSplitForThread(state, routeRef),
  );
  const routeForward = useSplitPanesStore((state) => state.routeForward);
  const clearRouteForward = useSplitPanesStore((state) => state.clearRouteForward);
  const forwardTo =
    routeForward !== null && routeForward.fromKey === routeKey && routedSplit === null
      ? routeForward.to
      : null;
  // The survivor shows at once, in the same workspace, so the other panes stay mounted. Under
  // Settings or Usage the URL is the modal's, so the route follows once the thread's route returns.
  const shownRef = forwardTo ?? routeRef;
  const shownTarget: ThreadRouteTarget =
    forwardTo === null ? target : { kind: "server", threadRef: forwardTo };
  const shownSplit = useSplitPanesStore((state) =>
    shownRef === null ? null : findSplitForThread(state, shownRef),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- forgets where a departed routed pane sent the route once the route has moved on
  useEffect(() => {
    if (routeForward !== null && routeForward.fromKey !== routeKey) clearRouteForward();
  }, [clearRouteForward, routeForward, routeKey]);

  const expandedKey = useSplitPanesStore((state) => state.expandedKey);
  const setExpanded = useSplitPanesStore((state) => state.setExpanded);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends the expansion once the route is on another pane of the split, so a return to the first does not expand it again
  useEffect(() => {
    if (expandedKey === null || routedSplit === null || expandedKey === routeKey) return;
    if (panesOf(routedSplit).some((pane) => scopedThreadKey(pane) === expandedKey)) {
      setExpanded(null);
    }
  }, [expandedKey, routeKey, routedSplit, setExpanded]);

  useOptionClickToSplit(wide && !background ? shownRef : null);

  return (
    <>
      <SplitLifecycleReconciler routeKey={routeKey} />
      {forwardTo !== null && !background ? (
        // The routed pane's thread left its split (archived, deleted or moved): the route goes to
        // the pane that takes its place, instead of upstream's missing-thread view sending it home.
        <Navigate
          to="/$environmentId/$threadId"
          params={buildThreadRouteParams(forwardTo)}
          replace
        />
      ) : null}
      <SplitWorkspace
        split={wide ? shownSplit : null}
        routeRef={shownRef}
        target={shownTarget}
        background={background}
        droppable={wide && !background}
      />
    </>
  );
}

/** The grid area's size while there is a grid, or null before the first measurement. */
function useAreaSize(active: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<PxSize | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the split area's size in the DOM, which the pane minimums depend on
  useLayoutEffect(() => {
    const area = ref.current;
    if (area === null || !active) return;
    const read = () =>
      setSize((current) =>
        current?.width === area.clientWidth && current.height === area.clientHeight
          ? current
          : { width: area.clientWidth, height: area.clientHeight },
      );
    read();
    return observeResize(area, read);
  }, [active]);
  return [ref, active ? size : null] as const;
}

const percent = (fraction: number) => `${fraction * 100}%`;

/** Places a pane in the grid, and gives a pane away from a window edge none of its titlebar room. */
function paneStyle(rect: FracRect): CSSProperties {
  const top = rect.y < 1e-6;
  const left = rect.x < 1e-6;
  const right = rect.x + rect.w > 1 - 1e-6;
  return {
    left: percent(rect.x),
    top: percent(rect.y),
    width: percent(rect.w),
    height: percent(rect.h),
    ...(top ? {} : { "--workspace-controls-top": "0px" }),
    // Room a collapsed sidebar's controls take, which only the top left pane has beside it.
    ...(top && left ? {} : { "--workspace-titlebar-content-left": "0.75rem" }),
    ...(top && right
      ? {}
      : { "--workspace-controls-right": "0.75rem", "--workspace-native-controls-inset": "0px" }),
  } as CSSProperties;
}

// Layout containment makes the routed ChatView's fixed titlebar controls sit in its own pane.
// Upstream sizes its inset to the window; here it fills the pane. A header below the top row must
// not drag the window (`initial`, as `.drag-region` in index.css explains).
const PANE_CLASS =
  "absolute flex min-h-0 min-w-0 flex-col overflow-hidden border-border [contain:layout] data-[split-inner-x=true]:border-l data-[split-inner-y=true]:border-t data-[split-inner-y=true]:[&_.drag-region]:[-webkit-app-region:initial]! [&>[data-slot=sidebar-inset]]:h-full!";

// Makes room for the split's controls at the end of upstream's header, or of its right panel's tabs.
const PANE_CONTROLS_CLASS =
  "[--split-controls-right:var(--workspace-controls-right)] [&>[data-slot=sidebar-inset]]:[--workspace-controls-right:calc(var(--split-controls-right)+3.5rem)] [&_[data-chat-header]]:pr-17! [&_[data-right-panel-tabbar]]:pr-42!";
// In a grid the details card never fits: it would move between panes with the focus and reflow
// each chat. Upstream then opens it from its header button, as in any narrow chat.
const NO_DETAILS_CARD_CLASS =
  "[&_[data-chat-canvas]>[aria-hidden]]:[--thread-details-panel-width:200vw]";

/**
 * The routed thread alone, or with the other panes of its split around it. Both are one element
 * tree, whose wrappers have no box of their own while the thread is alone, so a split that opens or
 * closes around a chat never remounts it.
 */
function SplitWorkspace(props: {
  readonly split: SavedSplit | null;
  readonly routeRef: ScopedThreadRef | null;
  readonly target: ThreadRouteTarget;
  readonly background: boolean;
  readonly droppable: boolean;
}) {
  const { split, routeRef, target, background, droppable } = props;
  const routeKey = routeRef === null ? null : scopedThreadKey(routeRef);
  const expandedKey = useSplitPanesStore((state) => state.expandedKey);
  const setExpanded = useSplitPanesStore((state) => state.setExpanded);
  const dissolve = useSplitPanesStore((state) => state.dissolve);
  // A drag brings the grid back while it lasts, so a thread is dropped on the layout it changes.
  const dragging = useThreadContextDragActive() && droppable;
  const expanded = split !== null && expandedKey === routeKey && !dragging;
  // The split that is drawn: an expanded pane looks as it does alone, plus the way back.
  const grid = expanded ? null : split;
  const navigate = useNavigate();
  const removeThread = useSplitPanesStore((state) => state.removeThread);
  const reconcile = useSplitPanesStore((state) => state.reconcile);
  const setRoot = useSplitPanesStore((state) => state.setRoot);
  const focusPane = useStableCallback((ref: ScopedThreadRef) =>
    navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) }),
  );
  // Only once the pane has the route: another navigation may have overtaken the one it asked for.
  const expandRouted = useStableCallback((ref: ScopedThreadRef) => {
    if (split !== null && routeKey === scopedThreadKey(ref)) setExpanded(ref);
  });
  const routedPaneRef = useRef<HTMLDivElement>(null);
  const restoreCaret = useStableCallback((ref: ScopedThreadRef, caret: ComposerCaret) => {
    if (routeKey !== scopedThreadKey(ref) || routedPaneRef.current === null) return;
    restoreComposerCaret(routedPaneRef.current, caret);
  });
  useRouteOwnedShortcuts(focusPane, grid === null || background);
  const [areaRef, area] = useAreaSize(grid !== null);
  // A divider drag draws from this draft and writes the store once, on release.
  const [draft, setDraft] = useState<{ readonly from: PaneNode; readonly root: PaneNode } | null>(
    null,
  );
  // Read in render from the atoms the routed view reads, so a routed thread that is archived,
  // deleted or moved never reaches upstream's missing-thread handling (which navigates home): the
  // route moves to the surviving pane instead, and the lifecycle reconciler updates the split.
  const { verdict } = usePaneLifecycle(split === null ? null : routeRef);
  const survivor =
    split === null || routeRef === null || routeKey === null || verdict === null
      ? null
      : routeSurvivor(split, routeRef, new Map([[routeKey, verdict]]));

  const saved =
    grid === null ? null : draft !== null && draft.from === grid.root ? draft.root : grid.root;
  const size = saved === null || area === null ? null : gridSize(saved, area);
  // Drawn weights: a pane saved under its minimum, on a larger window, is drawn at it.
  const drawn = saved !== null && size !== null ? fitTree(saved, size) : saved;
  const geometry = drawn === null ? null : treeGeometry(drawn);
  const paneProps = (key: string | null, extraClass?: string) => {
    const rect = key === null ? undefined : geometry?.panes.get(key);
    if (rect === undefined) return { className: cn("contents", extraClass) };
    return {
      "data-split-slot": key,
      "data-split-inner-x": rect.x > 1e-6,
      "data-split-inner-y": rect.y > 1e-6,
      className: cn(PANE_CLASS, extraClass),
      style: paneStyle(rect),
    };
  };
  // Panes are flat siblings, never nested like the tree, and the routed one keeps one key, so no
  // change of layout remounts a chat. Known limit: upstream's right panel picks inline or sheet by
  // window width, not pane width, so it can squeeze a narrow routed pane.
  return (
    <div
      className={
        grid === null
          ? "contents"
          : "relative flex h-svh min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden overscroll-y-none bg-background md:h-dvh"
      }
      // What upstream measures as the main area: alone, the routed view's own inset is it.
      data-slot={grid === null ? undefined : "sidebar-inset"}
      inert={background}
    >
      <div
        ref={areaRef}
        className={grid === null ? "contents" : "relative min-h-0 min-w-0 flex-1 overflow-auto"}
      >
        <div
          data-split-grid={grid === null ? undefined : true}
          className={grid === null ? "contents" : "relative"}
          style={grid === null ? undefined : (size ?? { width: "100%", height: "100%" })}
        >
          <div
            key="route"
            ref={routedPaneRef}
            data-split-pane-focused={grid === null ? undefined : true}
            {...paneProps(
              routeKey,
              split === null
                ? undefined
                : cn(PANE_CONTROLS_CLASS, !expanded && NO_DETAILS_CARD_CLASS),
            )}
          >
            {grid === null ? null : (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 top-0 z-40 h-0.5 bg-primary"
              />
            )}
            {/* Under a modal the route stays put; the forward runs when the thread's route returns. */}
            {survivor !== null && !background ? (
              <Navigate
                to="/$environmentId/$threadId"
                params={buildThreadRouteParams(survivor)}
                replace
              />
            ) : (
              <ThreadRouteView target={target} background={background} />
            )}
            {grid === null || routeRef === null ? null : <RoutedPaneGrip threadRef={routeRef} />}
            {split === null || routeRef === null ? null : (
              // Fixed like upstream's own controls: to the window, or to the pane in a grid.
              <div className="fixed top-(--workspace-controls-top) right-(--split-controls-right) z-50 flex h-[var(--workspace-topbar-height)] items-center">
                {expanded ? (
                  <SplitPaneControls
                    onBackToGrid={() => setExpanded(null)}
                    onCloseOthers={() => dissolve(split.id)}
                  />
                ) : (
                  <SplitPaneControls
                    onExpand={() => setExpanded(routeRef)}
                    // As when its thread is archived: the route goes on to the next pane.
                    onClose={() => reconcile(routeRef, { kind: "remove" }, true)}
                  />
                )}
              </div>
            )}
          </div>
          {grid === null
            ? null
            : panesOf(grid).map((paneRef) => {
                const key = scopedThreadKey(paneRef);
                return key === routeKey ? null : (
                  <div key={key} {...paneProps(key)}>
                    <SplitSecondaryPane
                      threadRef={paneRef}
                      background={background}
                      onFocus={(caret) =>
                        void focusPane(paneRef).then(() => caret && restoreCaret(paneRef, caret))
                      }
                      onRemove={() => removeThread(paneRef)}
                      onExpand={() => void focusPane(paneRef).then(() => expandRouted(paneRef))}
                    />
                  </div>
                );
              })}
          {grid === null || drawn === null || size === null
            ? null
            : geometry?.dividers.map((divider) => (
                <SplitDivider
                  key={`${divider.path.join(".")}:${divider.index}`}
                  divider={divider}
                  root={drawn}
                  size={size}
                  saved={grid.root}
                  onPreview={(from, next) => setDraft(next === null ? null : { from, root: next })}
                  onCommit={(from, next) => setRoot(grid.id, from, next)}
                />
              ))}
          {droppable && routeRef !== null ? (
            <SplitDropOverlay root={grid?.root ?? leaf(routeRef)} routeRef={routeRef} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * Drags the routed pane, as a secondary pane's title does. Its header is upstream's and drags the
 * window, so this is a handle over it, last in the pane so its no-drag area wins.
 */
function RoutedPaneGrip(props: { readonly threadRef: ScopedThreadRef }) {
  const { threadRef } = props;
  const title = useQuietThreadShell(threadRef)?.title ?? SPLIT_COPY.thread;
  return (
    <div
      aria-hidden
      data-split-grip
      className="group absolute top-0 left-1/2 z-40 flex h-4 w-14 -translate-x-1/2 cursor-grab touch-none justify-center pt-1.5 [-webkit-app-region:no-drag]"
      onPointerDown={(event) => startPaletteThreadDrag(event.nativeEvent, threadRef, title)}
    >
      <div className="h-1 w-8 rounded-full bg-muted-foreground/40 group-hover:bg-muted-foreground" />
    </div>
  );
}

/**
 * Commands that act on the routed chat's right panel or terminal drawer, which a secondary pane
 * does not draw. Pressed in a secondary pane they would act on the routed thread (or do nothing),
 * so the pane takes the route first and the key then runs for its thread. Closing a panel the
 * pane does not show is consumed and does nothing.
 */
const ROUTE_OWNED_COMMANDS = [
  "terminal.toggle",
  "rightPanel.toggle",
  "rightPanel.toggleMaximized",
  "diff.toggle",
  "preview.toggle",
] as const satisfies ReadonlyArray<KeybindingCommand>;

/** The saved split pane (not the routed one) that a key event belongs to, popups included. */
function secondarySplitPaneFor(target: EventTarget | null): ScopedThreadRef | null {
  const key = sideChatShortcutOwner(target)
    ?.closest<HTMLElement>("[data-split-pane]")
    ?.getAttribute("data-split-pane");
  return key == null ? null : parseScopedThreadKey(key);
}

/**
 * Presses `event`'s keys again on the page, for the routed chat, pinned to `command`: the command
 * they resolved to in the secondary pane, so a binding whose `when` held there (such as
 * `editableFocus` in its composer) is not resolved again under the page's focus.
 */
function replayKey(event: KeyboardEvent, command: KeybindingCommand) {
  const view = event.view ?? window;
  view.document.body.dispatchEvent(
    pinShortcutCommand(
      new KeyboardEvent("keydown", {
        key: event.key,
        code: event.code,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        bubbles: true,
        cancelable: true,
      }),
      command,
    ),
  );
}

function useRouteOwnedShortcuts(
  focusPane: (ref: ScopedThreadRef) => Promise<void>,
  background: boolean,
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the capture-phase scope that promotes a secondary pane for route-owned shortcuts
  useEffect(() => {
    if (background) return;
    const promoteThenReplay = (event: KeyboardEvent, command: KeybindingCommand) => {
      const paneRef = secondarySplitPaneFor(event.target);
      if (paneRef === null) return false;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return true;
      // The routed ChatView switches to the pane's thread in place; a frame after the route lands
      // it runs the same command for that thread.
      void focusPane(paneRef).then(() =>
        window.requestAnimationFrame(() => replayKey(event, command)),
      );
      return true;
    };
    const commands = Object.fromEntries(
      ROUTE_OWNED_COMMANDS.map((command) => [
        command,
        (event: KeyboardEvent) => promoteThenReplay(event, command),
      ]),
    );
    return registerCommands(
      {
        ...commands,
        "rightPanel.close": (event) => {
          if (secondarySplitPaneFor(event.target) === null) return false;
          event.preventDefault();
          event.stopPropagation();
          return true;
        },
      },
      { capture: true, when: (event) => secondarySplitPaneFor(event.target) !== null },
    );
  }, [background, focusPane]);
}

/**
 * Option-click on a sidebar thread opens it beside the thread on screen, without a drag. The
 * sidebar gives that click no meaning of its own; a thread already in this split, and a click with
 * no thread on screen, keep the sidebar's plain click.
 */
function useOptionClickToSplit(anchor: ScopedThreadRef | null) {
  const place = useSplitPanesStore((state) => state.place);
  const onClick = useStableCallback((event: MouseEvent) => {
    if (anchor === null || event.button !== 0 || !event.altKey) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target === null || target.closest("button, a, input") !== null) return;
    const key = target.closest("[data-sidebar-row]")?.getAttribute("data-sidebar-row");
    const clicked = key == null ? null : parseScopedThreadKey(key);
    // Shelf, group and draft rows carry the same attribute; only a listed thread can be a pane.
    if (clicked === null || readThreadShell(clicked) === null) return;
    const split = findSplitForThread(useSplitPanesStore.getState(), anchor);
    if (split && pathOf(split.root, clicked) !== null) return;
    event.preventDefault();
    event.stopPropagation();
    const placement = roomBeside(split?.root ?? leaf(anchor), anchor, clicked);
    if (placement === null || place(anchor, [clicked], placement) === 0) {
      toastManager.add({ type: "warning", title: SPLIT_COPY.noRoom });
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens ahead of the sidebar row's own click, which would navigate
  useEffect(() => {
    document.addEventListener("click", onClick, { capture: true });
    return () => document.removeEventListener("click", onClick, { capture: true });
  }, [onClick]);
}

/** Half of the anchor's pane: its right, or below it when it is taller than wide. Null: no room. */
function roomBeside(root: PaneNode, anchor: ScopedThreadRef, clicked: ScopedThreadRef) {
  const path = pathOf(root, anchor);
  const refs = refsWithRoom(root, [clicked]);
  const area = (
    document.querySelector("[data-split-grid]") ??
    document.querySelector('[data-slot="sidebar-inset"]')
  )?.getBoundingClientRect();
  if (path === null || area === undefined || refs.length === 0) return null;
  const rect = treeGeometry(fitTree(root, area)).panes.get(scopedThreadKey(anchor))!;
  const tall = rect.h * area.height > rect.w * area.width;
  return (
    (tall ? (["bottom", "right"] as const) : (["right", "bottom"] as const))
      .map((side) => ({ mode: "half", path, side }) as const)
      .find((placement) => previewPlacement(root, placement, refs, area) !== null) ?? null
  );
}
