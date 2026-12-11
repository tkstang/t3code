import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { KeybindingCommand, ScopedThreadRef } from "@t3tools/contracts";
import { Navigate, useNavigate } from "@tanstack/react-router";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import {
  threadContextDropTargetProps,
  useThreadContextDrop,
  useThreadContextDragGhost,
} from "../components/chat/threadContextDrag";
import type { ThreadContextDropRef } from "../components/chat/threadContextDrop.logic";
import { ThreadRouteView } from "../components/ThreadRouteView";
import { sideChatShortcutOwner } from "../components/chat/useChatShortcuts";
import { SidebarInset } from "../components/ui/sidebar";
import { toastManager } from "../components/ui/toast";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useStableCallback } from "../hooks/useStableCallback";
import { pinShortcutCommand } from "../keybindings";
import { cn } from "../lib/utils";
import { registerCommands } from "../shortcuts/dispatcher";
import { buildThreadRouteParams, type ThreadRouteTarget } from "../threadRoutes";
import {
  enforceMinFraction,
  equalRatios,
  feasibleMinFraction,
  findSplitForThread,
  MAX_SPLIT_PANES,
  MIN_PANE_WIDTH_PX,
  normalizeRatios,
  resizeRatios,
  routeSurvivor,
  type SavedSplit,
} from "./splitPanes.logic";
import { SplitSecondaryPane } from "./SplitSecondaryPane";
import { SplitLifecycleReconciler, usePaneLifecycle } from "./SplitLifecycle";
import { SPLIT_COPY } from "./copy";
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
  // Under Settings or Usage the URL is the modal's, so the route cannot move without closing it.
  // The survivor shows underneath instead, and the forward runs once the thread's route returns.
  const deferredForward = background && forwardTo !== null;
  const shownRef = deferredForward ? forwardTo : routeRef;
  const shownTarget: ThreadRouteTarget = deferredForward
    ? { kind: "server", threadRef: forwardTo }
    : target;
  const shownSplit = useSplitPanesStore((state) =>
    shownRef === null ? null : findSplitForThread(state, shownRef),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- forgets where a departed routed pane sent the route once the route has moved on
  useEffect(() => {
    if (routeForward !== null && routeForward.fromKey !== routeKey) clearRouteForward();
  }, [clearRouteForward, routeForward, routeKey]);

  let body: ReactNode;
  if (forwardTo !== null && !background) {
    // The routed pane's thread left its split (archived, deleted or moved): the route goes to the
    // pane that takes its place, instead of upstream's missing-thread view sending it home.
    body = (
      <Navigate to="/$environmentId/$threadId" params={buildThreadRouteParams(forwardTo)} replace />
    );
  } else if (shownRef === null || shownSplit === null || !wide) {
    body = (
      <>
        <ThreadRouteView target={shownTarget} background={background} />
        {shownRef !== null && wide && !background ? <SplitDropStrip anchor={shownRef} /> : null}
      </>
    );
  } else {
    body = (
      <SplitWorkspace
        split={shownSplit}
        routeRef={shownRef}
        target={shownTarget}
        background={background}
      />
    );
  }
  return (
    <>
      <SplitLifecycleReconciler routeKey={routeKey} />
      {body}
    </>
  );
}

function SplitWorkspace(props: {
  readonly split: SavedSplit;
  readonly routeRef: ScopedThreadRef;
  readonly target: ThreadRouteTarget;
  readonly background: boolean;
}) {
  const { split, routeRef, target, background } = props;
  const navigate = useNavigate();
  const rowRef = useRef<HTMLDivElement>(null);
  const routeKey = scopedThreadKey(routeRef);
  const focusedIndex = split.panes.findIndex((pane) => scopedThreadKey(pane) === routeKey);
  const savedRatios = normalizeRatios(split.ratios, split.panes.length);
  // A divider drag draws from this draft and writes the store once, on release.
  const [draft, setDraft] = useState<{
    readonly splitId: string;
    readonly ratios: ReadonlyArray<number>;
  } | null>(null);
  const ratios =
    draft !== null && draft.splitId === split.id && draft.ratios.length === split.panes.length
      ? draft.ratios
      : savedRatios;
  const setRatios = useSplitPanesStore((state) => state.setRatios);
  const removeThread = useSplitPanesStore((state) => state.removeThread);
  const dissolve = useSplitPanesStore((state) => state.dissolve);
  const focusPane = useStableCallback((ref: ScopedThreadRef) =>
    navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) }),
  );
  useRouteOwnedShortcuts(focusPane, background);
  // Read in render from the atoms the routed view reads, so a routed thread that is archived,
  // deleted or moved never reaches upstream's missing-thread handling (which navigates home): the
  // route moves to the surviving pane instead, and the lifecycle reconciler updates the split.
  const routeLifecycle = usePaneLifecycle(routeRef);
  const routeSurvivorRef =
    routeLifecycle.verdict === null
      ? null
      : routeSurvivor(split, routeRef, new Map([[routeKey, routeLifecycle.verdict]]));

  // What a resize starts from, read when it starts: the pane widths as drawn (a narrowed row can
  // draw a pane at its pixel floor, wider than its saved ratio) and the smallest share a pane may
  // take. `null` when the panes overflow the row at their minimum width, where no ratio would show
  // and resizing (reset included) is off.
  const resizeStart = (): ResizeStart | null => {
    const row = rowRef.current;
    const min = feasibleMinFraction(row?.getBoundingClientRect().width ?? 0, split.panes.length);
    if (row === null || min === null) return null;
    return {
      ratios: enforceMinFraction(measuredRatios(row, split.panes.length) ?? ratios, min),
      min,
    };
  };

  // Children keep one order so the routed ChatView never remounts when focus moves between panes;
  // CSS `order` places each pane and divider in the split's sequence.
  const paneStyle = (index: number): CSSProperties => ({
    order: index * 2,
    flexGrow: ratios[index] ?? 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: MIN_PANE_WIDTH_PX,
  });
  // Known limit: the routed right panel chooses inline vs sheet by viewport (`rightPanelLayout.ts`,
  // 980px), not pane width, so in a narrow routed pane it can squeeze the chat to its floor.
  // A pane-width breakpoint needs an upstream right-panel edit; the fork leaves it.
  return (
    <SidebarInset
      className="h-svh min-h-0 overflow-hidden overscroll-y-none md:h-dvh"
      inert={background}
    >
      <div ref={rowRef} className="relative flex h-full min-h-0 min-w-0 flex-1 overflow-x-auto">
        <div
          key="route"
          data-split-pane-focused="true"
          data-split-pane-slot={focusedIndex}
          // Layout containment makes the routed ChatView's fixed titlebar controls sit in this pane.
          className="relative flex min-h-0 flex-col [contain:layout]"
          style={paneStyle(focusedIndex)}
        >
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 z-40 h-0.5 bg-primary"
          />
          {/* Under a modal the route stays put; the forward runs when the thread's route returns. */}
          {routeSurvivorRef !== null && !background ? (
            <Navigate
              to="/$environmentId/$threadId"
              params={buildThreadRouteParams(routeSurvivorRef)}
              replace
            />
          ) : (
            <ThreadRouteView target={target} background={background} />
          )}
          {background ? null : <PaneReplaceDropZone paneRef={routeRef} focused />}
        </div>
        {split.panes.map((paneRef, index) =>
          index === focusedIndex ? null : (
            <div
              key={scopedThreadKey(paneRef)}
              data-split-pane-slot={index}
              className="relative flex min-h-0 flex-col border-l border-border [contain:layout]"
              style={paneStyle(index)}
            >
              <SplitSecondaryPane
                threadRef={paneRef}
                background={background}
                onFocus={() => void focusPane(paneRef)}
                onRemove={() => removeThread(paneRef)}
                onUnsplit={() => dissolve(split.id)}
              />
              {background ? null : <PaneReplaceDropZone paneRef={paneRef} focused={false} />}
            </div>
          ),
        )}
        {split.panes.slice(1).map((pane, index) => (
          <SplitResizeHandle
            key={`divider:${scopedThreadKey(pane)}`}
            order={index * 2 + 1}
            resizeStart={resizeStart}
            onDrag={(startRatios, deltaPx, min) => {
              const width = rowRef.current?.getBoundingClientRect().width ?? 0;
              if (width > 0) {
                setDraft({
                  splitId: split.id,
                  ratios: resizeRatios(startRatios, index, deltaPx / width, min),
                });
              }
            }}
            onDragEnd={() => {
              if (draft !== null && draft.splitId === split.id) setRatios(split.id, draft.ratios);
              setDraft(null);
            }}
            onStep={(delta) => {
              const start = resizeStart();
              if (start !== null) {
                setRatios(split.id, resizeRatios(start.ratios, index, delta, start.min));
              }
            }}
            onReset={() => {
              if (resizeStart() !== null) setRatios(split.id, equalRatios(split.panes.length));
            }}
          />
        ))}
        {!background && split.panes.length < MAX_SPLIT_PANES ? (
          <SplitDropStrip anchor={routeRef} inWorkspace />
        ) : null}
      </div>
    </SidebarInset>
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

interface ResizeStart {
  readonly ratios: ReadonlyArray<number>;
  readonly min: number;
}

/** Each pane's drawn share of the row, in split order; `null` until every pane has a width. */
function measuredRatios(row: HTMLElement, count: number): ReadonlyArray<number> | null {
  const widths = Array.from({ length: count }, () => 0);
  for (const pane of row.querySelectorAll<HTMLElement>(":scope > [data-split-pane-slot]")) {
    const slot = Number(pane.dataset.splitPaneSlot);
    if (Number.isInteger(slot) && slot >= 0 && slot < count) {
      widths[slot] = pane.getBoundingClientRect().width;
    }
  }
  const total = widths.reduce((sum, width) => sum + width, 0);
  return widths.every((width) => width > 0) ? widths.map((width) => width / total) : null;
}

function SplitResizeHandle(props: {
  readonly order: number;
  readonly resizeStart: () => ResizeStart | null;
  readonly onDrag: (startRatios: ReadonlyArray<number>, deltaPx: number, min: number) => void;
  readonly onDragEnd: () => void;
  readonly onStep: (delta: number) => void;
  readonly onReset: () => void;
}) {
  const drag = useRef<{ x: number; ratios: ReadonlyArray<number>; min: number } | null>(null);
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const start = props.resizeStart();
    if (start === null) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, ...start };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current === null) return;
    props.onDrag(drag.current.ratios, event.clientX - drag.current.x, drag.current.min);
  };
  const end = () => {
    if (drag.current === null) return;
    drag.current = null;
    props.onDragEnd();
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={SPLIT_COPY.resizePanes}
      tabIndex={0}
      className="group relative z-30 -mx-1 w-2 shrink-0 cursor-col-resize touch-none outline-none"
      style={{ order: props.order }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={props.onReset}
      onKeyDown={(event) => {
        const step = event.key === "ArrowLeft" ? -0.02 : event.key === "ArrowRight" ? 0.02 : 0;
        if (step === 0) return;
        event.preventDefault();
        props.onStep(step);
      }}
    >
      <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors group-hover:bg-primary/60 group-focus-visible:bg-primary" />
    </div>
  );
}

/** While a sidebar thread is dragged, a strip on the right edge adds it as a new pane. */
function SplitDropStrip(props: {
  readonly anchor: ScopedThreadRef;
  readonly inWorkspace?: boolean;
}) {
  const dragging = useThreadContextDragGhost() !== null;
  return dragging ? <SplitDropStripTarget {...props} /> : null;
}

function SplitDropStripTarget(props: {
  readonly anchor: ScopedThreadRef;
  readonly inWorkspace?: boolean;
}) {
  const { anchor } = props;
  const ref = useRef<HTMLDivElement>(null);
  const addPaneBeside = useSplitPanesStore((state) => state.addPaneBeside);
  useThreadContextDrop(
    ref,
    anchor.environmentId,
    `split-add:${scopedThreadKey(anchor)}`,
    (refs) => {
      let added = 0;
      for (const dropped of refs) {
        const result = addPaneBeside(anchor, toThreadRef(dropped));
        if (result === "full") break;
        if (result === "added") added += 1;
      }
      if (added < refs.length) {
        toastManager.add({ type: "warning", title: SPLIT_COPY.droppedPartial(refs.length, added) });
      }
    },
  );
  return (
    <div
      ref={ref}
      {...threadContextDropTargetProps()}
      className={cn(
        props.inWorkspace ? "absolute" : "fixed",
        "inset-y-0 right-0 z-50 flex w-24 items-center justify-center border-l-2 border-dashed border-primary/50 bg-primary/5 text-center text-xs font-medium text-primary backdrop-blur-sm data-[thread-context-over=true]:bg-primary/20",
      )}
      style={{ order: 999 }}
    >
      {SPLIT_COPY.dropToSplit}
    </div>
  );
}

/** While a sidebar thread is dragged, the top of a pane swaps in the dragged thread. */
function PaneReplaceDropZone(props: {
  readonly paneRef: ScopedThreadRef;
  readonly focused: boolean;
}) {
  const dragging = useThreadContextDragGhost() !== null;
  return dragging ? <PaneReplaceDropZoneTarget {...props} /> : null;
}

function PaneReplaceDropZoneTarget(props: {
  readonly paneRef: ScopedThreadRef;
  readonly focused: boolean;
}) {
  const { paneRef, focused } = props;
  const navigate = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  const replacePane = useSplitPanesStore((state) => state.replacePane);
  useThreadContextDrop(
    ref,
    paneRef.environmentId,
    `split-replace:${scopedThreadKey(paneRef)}`,
    (refs) => {
      const first = refs[0];
      if (first === undefined) return;
      if (refs.length > 1) {
        toastManager.add({ type: "warning", title: SPLIT_COPY.showHereTakesOne(refs.length) });
      }
      const dropped = toThreadRef(first);
      replacePane(paneRef, dropped);
      // The routed thread left the split, so the route follows the pane it was in.
      if (focused) {
        void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(dropped) });
      }
    },
  );
  return (
    <div
      ref={ref}
      {...threadContextDropTargetProps()}
      className="absolute inset-x-2 top-12 z-40 flex h-1/4 items-center justify-center rounded-lg border-2 border-dashed border-primary/50 bg-background/70 text-xs font-medium text-primary backdrop-blur-sm data-[thread-context-over=true]:bg-primary/20"
    >
      {SPLIT_COPY.showHere}
    </div>
  );
}

function toThreadRef(ref: ThreadContextDropRef): ScopedThreadRef {
  return { environmentId: ref.environmentId, threadId: ref.threadId };
}
