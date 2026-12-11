import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useRef, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";

import {
  threadContextDropTargetProps,
  useThreadContextDrop,
  useThreadContextDragGhost,
} from "../components/chat/threadContextDrag";
import type { ThreadContextDropRef } from "../components/chat/threadContextDrop.logic";
import { ThreadRouteView } from "../components/ThreadRouteView";
import { SidebarInset } from "../components/ui/sidebar";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useStableCallback } from "../hooks/useStableCallback";
import { cn } from "../lib/utils";
import { buildThreadRouteParams, type ThreadRouteTarget } from "../threadRoutes";
import {
  equalRatios,
  findSplitForThread,
  MAX_SPLIT_PANES,
  normalizeRatios,
  resizeRatios,
  type SavedSplit,
} from "./splitPanes.logic";
import { SplitSecondaryPane } from "./SplitSecondaryPane";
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
  const split = useSplitPanesStore((state) =>
    routeRef === null ? null : findSplitForThread(state, routeRef),
  );
  if (routeRef === null || split === null || !wide) {
    return (
      <>
        <ThreadRouteView target={target} background={background} />
        {routeRef !== null && wide && !background ? <SplitDropStrip anchor={routeRef} /> : null}
      </>
    );
  }
  return (
    <SplitWorkspace split={split} routeRef={routeRef} target={target} background={background} />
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
  const ratios = normalizeRatios(split.ratios, split.panes.length);
  const setRatios = useSplitPanesStore((state) => state.setRatios);
  const removeThread = useSplitPanesStore((state) => state.removeThread);
  const dissolve = useSplitPanesStore((state) => state.dissolve);
  const focusPane = useStableCallback((ref: ScopedThreadRef) => {
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  });

  // Children keep one order so the routed ChatView never remounts when focus moves between panes;
  // CSS `order` places each pane and divider in the split's sequence.
  const paneStyle = (index: number): CSSProperties => ({
    order: index * 2,
    flexGrow: ratios[index] ?? 1,
    flexShrink: 1,
    flexBasis: 0,
  });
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
          className="relative flex min-h-0 min-w-[320px] flex-col [contain:layout]"
          style={paneStyle(focusedIndex)}
        >
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 z-40 h-0.5 bg-primary"
          />
          <ThreadRouteView target={target} background={background} />
          {background ? null : <PaneReplaceDropZone paneRef={routeRef} focused />}
        </div>
        {split.panes.map((paneRef, index) =>
          index === focusedIndex ? null : (
            <div
              key={scopedThreadKey(paneRef)}
              className="relative flex min-h-0 min-w-[320px] flex-col border-l border-border [contain:layout]"
              style={paneStyle(index)}
            >
              <SplitSecondaryPane
                threadRef={paneRef}
                background={background}
                onFocus={() => focusPane(paneRef)}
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
            onDrag={(startRatios, deltaPx) => {
              const width = rowRef.current?.getBoundingClientRect().width ?? 0;
              if (width > 0) setRatios(split.id, resizeRatios(startRatios, index, deltaPx / width));
            }}
            onStep={(delta) => setRatios(split.id, resizeRatios(ratios, index, delta))}
            onReset={() => setRatios(split.id, equalRatios(split.panes.length))}
            ratios={ratios}
          />
        ))}
        {!background && split.panes.length < MAX_SPLIT_PANES ? (
          <SplitDropStrip anchor={routeRef} inWorkspace />
        ) : null}
      </div>
    </SidebarInset>
  );
}

function SplitResizeHandle(props: {
  readonly order: number;
  readonly ratios: ReadonlyArray<number>;
  readonly onDrag: (startRatios: ReadonlyArray<number>, deltaPx: number) => void;
  readonly onStep: (delta: number) => void;
  readonly onReset: () => void;
}) {
  const drag = useRef<{ x: number; ratios: ReadonlyArray<number> } | null>(null);
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, ratios: props.ratios };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current === null) return;
    props.onDrag(drag.current.ratios, event.clientX - drag.current.x);
  };
  const end = () => {
    drag.current = null;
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
      onDoubleClick={props.onReset}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") props.onStep(-0.02);
        else if (event.key === "ArrowRight") props.onStep(0.02);
        else return;
        event.preventDefault();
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
      for (const dropped of refs.slice(0, MAX_SPLIT_PANES)) {
        if (addPaneBeside(anchor, toThreadRef(dropped)) === "full") break;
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
