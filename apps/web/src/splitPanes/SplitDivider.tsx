import { useRef, type PointerEvent as ReactPointerEvent } from "react";

import { cn } from "../lib/utils";
import { SPLIT_COPY } from "./copy";
import {
  equalizeBranch,
  fitTree,
  type PaneDivider,
  type PaneNode,
  type PxSize,
  resizeBranch,
  withBranchWeights,
} from "./splitTree";

const KEY_STEP = 0.02;

/**
 * The boundary between two neighbours of one row or column. A drag previews through `onPreview`
 * and commits once, on release. Arrow keys step it, and a double click evens out its row or column.
 * It moves the panes as drawn, and saves only its own branch: the drawn weights of another may be
 * raised to fit this window.
 */
export function SplitDivider(props: {
  readonly divider: PaneDivider;
  /** The tree as drawn, the size it is drawn at, and the saved tree it comes from. */
  readonly root: PaneNode;
  readonly size: PxSize;
  readonly saved: PaneNode;
  /** Both name the saved tree the resize started from, which may have changed since. */
  readonly onPreview: (from: PaneNode, next: PaneNode | null) => void;
  readonly onCommit: (from: PaneNode, next: PaneNode) => void;
}) {
  const { divider, root, size, saved, onPreview, onCommit } = props;
  const { branchRect, position } = divider;
  const row = divider.axis === "row";
  const extent = row ? branchRect.w * size.width : branchRect.h * size.height;
  const drag = useRef<{
    readonly drawn: PaneNode;
    readonly saved: PaneNode;
    readonly start: number;
    readonly at: number;
    latest: PaneNode;
  } | null>(null);
  const commit = (from: PaneNode, drawn: PaneNode) =>
    onCommit(from, withBranchWeights(from, drawn, divider.path));
  const pointer = (event: ReactPointerEvent) => (row ? event.clientX : event.clientY);

  const end = (keep: boolean) => {
    const active = drag.current;
    if (active === null) return;
    drag.current = null;
    if (keep && active.latest !== active.drawn) commit(active.saved, active.latest);
    onPreview(active.saved, null);
  };
  return (
    <div
      role="separator"
      aria-orientation={row ? "vertical" : "horizontal"}
      aria-label={SPLIT_COPY.resizePanes}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(position * 100)}
      tabIndex={0}
      className={cn(
        "group absolute z-30 touch-none outline-none [-webkit-app-region:no-drag]",
        row ? "w-2 -translate-x-1/2 cursor-col-resize" : "h-2 -translate-y-1/2 cursor-row-resize",
      )}
      style={
        row
          ? {
              left: `${(branchRect.x + position * branchRect.w) * 100}%`,
              top: `${branchRect.y * 100}%`,
              height: `${branchRect.h * 100}%`,
            }
          : {
              top: `${(branchRect.y + position * branchRect.h) * 100}%`,
              left: `${branchRect.x * 100}%`,
              width: `${branchRect.w * 100}%`,
            }
      }
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { drawn: root, saved, start: pointer(event), at: position, latest: root };
      }}
      onPointerMove={(event) => {
        const active = drag.current;
        if (active === null) return;
        const moved = active.at + (pointer(event) - active.start) / extent;
        active.latest = resizeBranch(active.drawn, divider, moved, extent);
        onPreview(active.saved, withBranchWeights(active.saved, active.latest, divider.path));
      }}
      onPointerUp={() => end(true)}
      onPointerCancel={() => end(false)}
      onLostPointerCapture={() => end(true)}
      onDoubleClick={() => {
        const even = fitTree(equalizeBranch(root, divider.path), size);
        // No room to move means the grid is drawn at its minimums: keep what was saved.
        if (resizeBranch(root, divider, position + 1, extent) !== root) commit(saved, even);
        else if (resizeBranch(root, divider, position - 1, extent) !== root) commit(saved, even);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && drag.current !== null) {
          event.preventDefault();
          end(false);
          return;
        }
        const back = row ? "ArrowLeft" : "ArrowUp";
        const forward = row ? "ArrowRight" : "ArrowDown";
        const step = event.key === back ? -KEY_STEP : event.key === forward ? KEY_STEP : 0;
        if (step === 0) return;
        event.preventDefault();
        const next = resizeBranch(root, divider, position + step, extent);
        if (next !== root) commit(saved, next);
      }}
    >
      <div
        className={cn(
          "absolute bg-transparent transition-colors group-hover:bg-primary/60 group-focus-visible:bg-primary",
          row
            ? "inset-y-0 left-1/2 w-px -translate-x-1/2"
            : "inset-x-0 top-1/2 h-px -translate-y-1/2",
        )}
      />
    </div>
  );
}
