import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useLayoutEffect, useRef, useState } from "react";

import {
  readThreadContextDragGhost,
  THREAD_CONTEXT_DROP_EVENT,
  threadContextDropTargetProps,
  type ThreadContextDragGhost,
  useThreadContextDragGhost,
  useThreadContextDrop,
} from "../components/chat/threadContextDrag";
import type { ThreadContextDropRef } from "../components/chat/threadContextDrop.logic";
import { toastManager } from "../components/ui/toast";
import { cn } from "../lib/utils";
import { buildThreadRouteParams } from "../threadRoutes";
import { SPLIT_COPY } from "./copy";
import { refsWithRoom } from "./splitPanes.logic";
import { useSplitPanesStore } from "./splitPanesStore";
import {
  type DropHit,
  leavesOf,
  type PaneNode,
  pathOf,
  type PxRect,
  resolveDrop,
  sideAxis,
} from "./splitTree";

const COMPOSER_SELECTOR = '[data-chat-composer-form="true"]';
const OVER_ATTRIBUTE = "data-thread-context-over";

type Hit =
  | { readonly kind: "composer"; readonly composer: HTMLElement }
  | {
      readonly kind: "pane";
      readonly paneRef: ScopedThreadRef;
      readonly drop: DropHit;
      /** What the drop fills, relative to the overlay. */
      readonly preview: PxRect;
    };

interface OverlayProps {
  /** The saved split, or the one thread on screen as a lone leaf. */
  readonly root: PaneNode;
  /** The whole split while `root` is one pane of it, expanded. A drop then brings the grid back. */
  readonly expandedIn: PaneNode | null;
  readonly routeRef: ScopedThreadRef;
}

/**
 * While a thread is dragged, one layer over the chat area takes the drop and shows where it would
 * land: half of the pane under the pointer, or, right at an edge, a full row or column beside it.
 * Over a composer the drop is handed on, so a thread still attaches there as context.
 */
export function SplitDropOverlay(props: OverlayProps) {
  const ghost = useThreadContextDragGhost();
  return ghost === null ? null : <ActiveOverlay {...props} ghost={ghost} />;
}

function hitTest(
  overlay: HTMLElement,
  root: PaneNode,
  routeRef: ScopedThreadRef,
  ghost: ThreadContextDragGhost,
): Hit | null {
  const point = ghost;
  const grid = overlay.getBoundingClientRect();
  const inSplit = root.kind === "branch";
  const scroller = inSplit ? overlay.closest("[data-split-grid]")?.parentElement : null;
  const host = inSplit
    ? [...(overlay.parentElement?.children ?? [])].find((pane) => {
        const rect = pane.getBoundingClientRect();
        return (
          pane.hasAttribute("data-split-slot") &&
          point.x >= rect.left &&
          point.x < rect.right &&
          point.y >= rect.top &&
          point.y < rect.bottom
        );
      })
    : document.querySelector('[data-slot="sidebar-inset"]');
  if (!host) return null;
  const key = host.getAttribute("data-split-slot");
  const paneRef = key === null ? routeRef : parseScopedThreadKey(key);
  if (paneRef === null) return null;
  const pane = host.getBoundingClientRect();
  const composer = host.querySelector<HTMLElement>(COMPOSER_SELECTOR);
  const form = composer?.getBoundingClientRect();
  const hasForm = form !== undefined && form.height > 0;
  if (
    composer &&
    hasForm &&
    point.x >= form.left &&
    point.x <= form.right &&
    point.y >= form.top &&
    point.y <= form.bottom
  ) {
    return { kind: "composer", composer };
  }
  const bottom = hasForm ? form.top : pane.bottom;
  const drop = resolveDrop({
    root,
    ref: paneRef,
    pane: { left: pane.left, top: pane.top, width: pane.width, height: bottom - pane.top },
    grid,
    area: scroller ? { width: scroller.clientWidth, height: scroller.clientHeight } : grid,
    point,
    dragged: ghost.refs,
    placeable: refsWithRoom(root, ghost.refs),
  });
  if (drop === null) return null;
  const preview =
    drop.kind === "place"
      ? {
          left: drop.preview.x * grid.width,
          top: drop.preview.y * grid.height,
          width: drop.preview.w * grid.width,
          height: drop.preview.h * grid.height,
        }
      : {
          left: pane.left - grid.left,
          top: pane.top - grid.top,
          width: pane.width,
          height: pane.height,
        };
  return { kind: "pane", paneRef, drop, preview };
}

function dropLabel(drop: DropHit): string {
  if (drop.kind === "show") return drop.noRoom ? SPLIT_COPY.showHereNoRoom : SPLIT_COPY.showHere;
  const { mode, side } = drop.placement;
  if (mode === "half") return SPLIT_COPY.splitPane[side];
  return sideAxis(side) === "row" ? SPLIT_COPY.newColumn : SPLIT_COPY.newRow;
}

function ActiveOverlay(props: OverlayProps & { readonly ghost: ThreadContextDragGhost }) {
  const { root, expandedIn, routeRef, ghost } = props;
  const navigate = useNavigate();
  const overlayRef = useRef<HTMLDivElement>(null);
  const [hit, setHit] = useState<Hit | null>(null);
  const place = useSplitPanesStore((state) => state.place);
  const replacePane = useSplitPanesStore((state) => state.replacePane);
  const alone = root.kind === "leaf";

  // Alone, upstream owns the container, so the layer is fixed over the main area it measures.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- places the layer over the measured main area in the DOM before paint
  useLayoutEffect(() => {
    const overlay = overlayRef.current;
    const main = document.querySelector('[data-slot="sidebar-inset"]')?.getBoundingClientRect();
    if (!alone || !overlay || !main) return;
    overlay.style.left = `${main.left}px`;
    overlay.style.top = `${main.top}px`;
    overlay.style.width = `${main.width}px`;
    overlay.style.height = `${main.height}px`;
  }, [alone]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the panes under the drag pointer, which only the DOM knows
  useLayoutEffect(() => {
    const overlay = overlayRef.current;
    setHit(overlay ? hitTest(overlay, root, routeRef, ghost) : null);
  }, [ghost, root, routeRef]);
  const composer = hit?.kind === "composer" ? hit.composer : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- marks the composer under the pointer, as the drag channel does for a target it finds itself
  useLayoutEffect(() => {
    composer?.setAttribute(OVER_ATTRIBUTE, "true");
    return () => composer?.removeAttribute(OVER_ATTRIBUTE);
  }, [composer]);

  useThreadContextDrop(overlayRef, routeRef.environmentId, "split", (refs) => {
    // Measured again: the release can land away from the last move, or after a scroll.
    const released = readThreadContextDragGhost() ?? ghost;
    const overlay = overlayRef.current;
    const hit = overlay ? hitTest(overlay, root, routeRef, released) : null;
    if (hit === null) return;
    if (hit.kind === "composer") {
      hit.composer.dispatchEvent(new CustomEvent(THREAD_CONTEXT_DROP_EVENT, { detail: refs }));
      return;
    }
    const dropped = refs.map(toThreadRef);
    if (hit.drop.kind === "place") {
      const path = expandedIn === null ? null : pathOf(expandedIn, hit.paneRef);
      const placement = path === null ? hit.drop.placement : { ...hit.drop.placement, path };
      const placed = place(hit.paneRef, dropped, placement);
      if (placed === 0) toastManager.add({ type: "warning", title: SPLIT_COPY.noRoom });
      if (placed > 0 && placed < dropped.length) {
        toastManager.add({
          type: "warning",
          title: SPLIT_COPY.droppedPartial(dropped.length, placed),
        });
      }
      return;
    }
    const first = dropped[0];
    if (first === undefined) return;
    if (dropped.length > 1) {
      toastManager.add({ type: "warning", title: SPLIT_COPY.showHereTakesOne(dropped.length) });
    }
    const wasOpen = leavesOf(root).some((node) => sameThread(node.ref, first));
    replacePane(hit.paneRef, first);
    // The routed thread left the split, so the route follows the pane it was in. A swap keeps it.
    if (sameThread(hit.paneRef, routeRef) && !wasOpen) {
      void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(first) });
    }
  });

  return (
    <div
      ref={overlayRef}
      {...threadContextDropTargetProps()}
      data-split-drop-overlay
      className={cn("z-50", alone ? "fixed" : "absolute inset-0")}
    >
      {hit?.kind === "pane" ? (
        <div
          data-split-drop-preview
          className="pointer-events-none absolute p-1 transition-[left,top,width,height] duration-100 motion-reduce:transition-none"
          style={hit.preview}
        >
          <div className="flex size-full items-center justify-center rounded-lg border-2 border-primary/60 bg-primary/15 text-center text-sm font-medium text-primary">
            <span className="rounded-md bg-background/90 px-2 py-1">{dropLabel(hit.drop)}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const sameThread = (a: ScopedThreadRef, b: ScopedThreadRef) =>
  a.environmentId === b.environmentId && a.threadId === b.threadId;

function toThreadRef(ref: ThreadContextDropRef): ScopedThreadRef {
  return { environmentId: ref.environmentId, threadId: ref.threadId };
}
