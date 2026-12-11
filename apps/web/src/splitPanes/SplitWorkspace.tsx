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
import { cn } from "../lib/utils";
import { registerCommands } from "../shortcuts/dispatcher";
import { buildThreadRouteParams, type ThreadRouteTarget } from "../threadRoutes";
import {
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
  const split = useSplitPanesStore((state) =>
    routeRef === null ? null : findSplitForThread(state, routeRef),
  );
  const routeForward = useSplitPanesStore((state) => state.routeForward);
  const clearRouteForward = useSplitPanesStore((state) => state.clearRouteForward);
  const forwarding = routeForward !== null && routeForward.fromKey === routeKey && split === null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- forgets where a departed routed pane sent the route once the route has moved on
  useEffect(() => {
    if (routeForward !== null && routeForward.fromKey !== routeKey) clearRouteForward();
  }, [clearRouteForward, routeForward, routeKey]);

  let body: ReactNode;
  if (forwarding) {
    // The routed pane's thread left its split (archived, deleted or moved): the route goes to the
    // pane that takes its place, instead of upstream's missing-thread view sending it home.
    body = (
      <Navigate
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(routeForward.to)}
        replace
      />
    );
  } else if (routeRef === null || split === null || !wide) {
    body = (
      <>
        <ThreadRouteView target={target} background={background} />
        {routeRef !== null && wide && !background ? <SplitDropStrip anchor={routeRef} /> : null}
      </>
    );
  } else {
    body = (
      <SplitWorkspace split={split} routeRef={routeRef} target={target} background={background} />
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

  // Pixel bounds for a drag, read when it starts: `null` when the panes overflow the row at their
  // minimum width, where no ratio would show and resizing is off.
  const minFraction = () =>
    feasibleMinFraction(rowRef.current?.getBoundingClientRect().width ?? 0, split.panes.length);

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
          // Layout containment makes the routed ChatView's fixed titlebar controls sit in this pane.
          className="relative flex min-h-0 flex-col [contain:layout]"
          style={paneStyle(focusedIndex)}
        >
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 z-40 h-0.5 bg-primary"
          />
          {routeSurvivorRef !== null ? (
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
            ratios={ratios}
            minFraction={minFraction}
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
            onStep={(delta, min) => setRatios(split.id, resizeRatios(ratios, index, delta, min))}
            onReset={() => setRatios(split.id, equalRatios(split.panes.length))}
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

function replayKey(event: KeyboardEvent) {
  const view = event.view ?? window;
  view.document.body.dispatchEvent(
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
  );
}

function useRouteOwnedShortcuts(
  focusPane: (ref: ScopedThreadRef) => Promise<void>,
  background: boolean,
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the capture-phase scope that promotes a secondary pane for route-owned shortcuts
  useEffect(() => {
    if (background) return;
    const promoteThenReplay = (event: KeyboardEvent) => {
      const paneRef = secondarySplitPaneFor(event.target);
      if (paneRef === null) return false;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return true;
      // The routed ChatView switches to the pane's thread in place; a frame after the route lands
      // it handles the same key for that thread, with focus on the page rather than in a pane.
      void focusPane(paneRef).then(() => window.requestAnimationFrame(() => replayKey(event)));
      return true;
    };
    const commands = Object.fromEntries(
      ROUTE_OWNED_COMMANDS.map((command) => [command, promoteThenReplay]),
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

function SplitResizeHandle(props: {
  readonly order: number;
  readonly ratios: ReadonlyArray<number>;
  readonly minFraction: () => number | null;
  readonly onDrag: (startRatios: ReadonlyArray<number>, deltaPx: number, min: number) => void;
  readonly onDragEnd: () => void;
  readonly onStep: (delta: number, min: number) => void;
  readonly onReset: () => void;
}) {
  const drag = useRef<{ x: number; ratios: ReadonlyArray<number>; min: number } | null>(null);
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const min = props.minFraction();
    if (min === null) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, ratios: props.ratios, min };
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
        const min = props.minFraction();
        if (min !== null) props.onStep(step, min);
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
