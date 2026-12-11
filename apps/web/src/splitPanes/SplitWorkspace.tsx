import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { KeybindingCommand, ScopedThreadRef } from "@t3tools/contracts";
import { Navigate, useNavigate } from "@tanstack/react-router";
import {
  useEffect,
  useLayoutEffect,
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
import { readThreadShell } from "../state/entities";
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

  useOptionClickToSplit(wide && !background ? shownRef : null);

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
        {shownRef !== null && wide && !background ? (
          <PaneDropZones paneRef={shownRef} index={0} paneCount={1} focused />
        ) : null}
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
          {background ? null : (
            <PaneDropZones
              paneRef={routeRef}
              index={focusedIndex}
              paneCount={split.panes.length}
              focused
            />
          )}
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
              {background ? null : (
                <PaneDropZones
                  paneRef={paneRef}
                  index={index}
                  paneCount={split.panes.length}
                  focused={false}
                />
              )}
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

/**
 * Option-click on a sidebar thread opens it beside the thread on screen, without a drag. The
 * sidebar gives that click no meaning of its own; a thread already in this split, and a click with
 * no thread on screen, keep the sidebar's plain click.
 */
function useOptionClickToSplit(anchor: ScopedThreadRef | null) {
  const addPaneBeside = useSplitPanesStore((state) => state.addPaneBeside);
  const onClick = useStableCallback((event: MouseEvent) => {
    if (anchor === null || event.button !== 0 || !event.altKey) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target === null || target.closest("button, a, input") !== null) return;
    const key = target.closest("[data-sidebar-row]")?.getAttribute("data-sidebar-row");
    const clicked = key == null ? null : parseScopedThreadKey(key);
    // Shelf, group and draft rows carry the same attribute; only a listed thread can be a pane.
    if (clicked === null || readThreadShell(clicked) === null) return;
    const result = addPaneBeside(anchor, clicked);
    if (result === "unchanged") return;
    event.preventDefault();
    event.stopPropagation();
    if (result === "full") {
      toastManager.add({ type: "warning", title: SPLIT_COPY.splitFull });
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens ahead of the sidebar row's own click, which would navigate
  useEffect(() => {
    document.addEventListener("click", onClick, { capture: true });
    return () => document.removeEventListener("click", onClick, { capture: true });
  }, [onClick]);
}

interface PaneDropZonesProps {
  readonly paneRef: ScopedThreadRef;
  readonly index: number;
  /** 1 while the thread shows alone. */
  readonly paneCount: number;
  readonly focused: boolean;
}

/**
 * While a sidebar thread is dragged, the whole chat above its composer takes the drop: its left or
 * right side opens the thread on that side, and in a split the middle swaps it into the pane. The
 * composer stays uncovered, so a drop there still attaches the thread as context.
 */
function PaneDropZones(props: PaneDropZonesProps) {
  const dragging = useThreadContextDragGhost() !== null;
  return dragging ? <PaneDropZonesOverlay {...props} /> : null;
}

function PaneDropZonesOverlay(props: PaneDropZonesProps) {
  const { paneRef, index, paneCount, focused } = props;
  const inSplit = paneCount > 1;
  const navigate = useNavigate();
  const overlayRef = useRef<HTMLDivElement>(null);
  const addPaneBeside = useSplitPanesStore((state) => state.addPaneBeside);
  const replacePane = useSplitPanesStore((state) => state.replacePane);
  // Placed from what is on screen when the drag starts, before paint: over the pane in a split,
  // over the main area when the thread shows alone and upstream owns the container.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- positions the overlay element from the measured chat area and composer before paint
  useLayoutEffect(() => {
    const overlay = overlayRef.current;
    const host = inSplit
      ? overlay?.parentElement
      : document.querySelector<HTMLElement>('[data-slot="sidebar-inset"]');
    if (!overlay || !host) return;
    const area = host.getBoundingClientRect();
    const composer = host
      .querySelector<HTMLElement>('[data-chat-composer-form="true"]')
      ?.getBoundingClientRect();
    const bottom = composer && composer.height > 0 ? composer.top - 8 : area.bottom;
    overlay.style.left = `${inSplit ? 0 : area.left}px`;
    overlay.style.top = `${inSplit ? 0 : area.top}px`;
    overlay.style.width = `${area.width}px`;
    overlay.style.height = `${Math.max(0, bottom - area.top)}px`;
  }, [inSplit]);

  const openBeside = (refs: ReadonlyArray<ThreadContextDropRef>, at: number) => {
    let added = 0;
    for (const dropped of refs) {
      const result = addPaneBeside(paneRef, toThreadRef(dropped), at + added);
      if (result === "full") break;
      if (result === "added") added += 1;
    }
    if (added < refs.length) {
      toastManager.add({ type: "warning", title: SPLIT_COPY.droppedPartial(refs.length, added) });
    }
  };
  const showHere = (refs: ReadonlyArray<ThreadContextDropRef>) => {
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
  };
  const canAdd = paneCount < MAX_SPLIT_PANES;
  return (
    <div
      ref={overlayRef}
      data-split-drop-zones
      className={cn("z-50 flex gap-1 p-1", inSplit ? "absolute" : "fixed")}
    >
      {canAdd ? (
        <DropZone
          paneRef={paneRef}
          zone="left"
          label={SPLIT_COPY.dropLeft}
          onDrop={(refs) => openBeside(refs, index)}
        />
      ) : null}
      {inSplit ? (
        <DropZone paneRef={paneRef} zone="here" label={SPLIT_COPY.showHere} onDrop={showHere} />
      ) : null}
      {canAdd ? (
        <DropZone
          paneRef={paneRef}
          zone="right"
          label={SPLIT_COPY.dropRight}
          onDrop={(refs) => openBeside(refs, index + 1)}
        />
      ) : null}
    </div>
  );
}

function DropZone(props: {
  readonly paneRef: ScopedThreadRef;
  readonly zone: "left" | "here" | "right";
  readonly label: string;
  readonly onDrop: (refs: ReadonlyArray<ThreadContextDropRef>) => void;
}) {
  const { paneRef, zone, label, onDrop } = props;
  const ref = useRef<HTMLDivElement>(null);
  useThreadContextDrop(
    ref,
    paneRef.environmentId,
    `split-${zone}:${scopedThreadKey(paneRef)}`,
    onDrop,
  );
  return (
    <div
      ref={ref}
      {...threadContextDropTargetProps()}
      data-split-drop-zone={zone}
      className="flex min-w-0 flex-1 items-center justify-center rounded-lg border-2 border-dashed border-primary/30 bg-primary/5 p-1 text-center text-xs font-medium text-primary data-[thread-context-over=true]:border-primary data-[thread-context-over=true]:bg-primary/20"
    >
      {label}
    </div>
  );
}

function toThreadRef(ref: ThreadContextDropRef): ScopedThreadRef {
  return { environmentId: ref.environmentId, threadId: ref.threadId };
}
