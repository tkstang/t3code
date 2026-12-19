import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { type ReactNode, useLayoutEffect } from "react";
import { cn } from "~/lib/utils";
import {
  animateSidebarLayoutChanges,
  NEEDS_INPUT_SECTION_STYLE,
  sidebarMarkerId,
  type SidebarListMarker,
} from "../Sidebar.logic";
import { SIDEBAR_SORTABLE_DRAG_DISABLED } from "./SidebarThreadRow";

function SortableSidebarMarker(props: {
  marker: SidebarListMarker;
  className?: string;
  children?: ReactNode;
  revealOverflow?: boolean;
  "data-testid"?: string;
}) {
  const { node, setNodeRef, transform, transition } = useSortable({
    id: sidebarMarkerId(props.marker),
    disabled: SIDEBAR_SORTABLE_DRAG_DISABLED,
    animateLayoutChanges: animateSidebarLayoutChanges,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the projected drop box inside the scroll viewport as drag transforms move it
  useLayoutEffect(() => {
    if (props.revealOverflow && transform?.y !== undefined) {
      node.current?.firstElementChild?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [node, props.revealOverflow, transform?.y]);
  return (
    <li
      ref={setNodeRef}
      data-thread-selection-safe
      data-testid={props["data-testid"]}
      className={cn("list-none", props.className)}
      style={{
        transform: CSS.Translate.toString(transform),
        transition: props.marker.endsWith("-placeholder") ? "none" : transition,
        visibility: transform?.scaleY === 0 ? "hidden" : undefined,
      }}
    >
      {props.children}
    </li>
  );
}

export function SidebarSectionPlaceholder(props: {
  marker: "active-placeholder" | "settled-placeholder";
  label: string;
  showHint: boolean;
  isDropTarget: boolean;
}) {
  return (
    <SortableSidebarMarker
      marker={props.marker}
      data-testid={`sidebar-${props.marker}`}
      className="relative mx-0.5 -mb-px h-0"
      // Revealing on every drag scrolls the list out from under the pointer.
      revealOverflow={
        props.marker === "settled-placeholder" && props.showHint && props.isDropTarget
      }
    >
      {props.showHint ? (
        <div
          className={cn(
            "absolute inset-x-0 top-0 flex h-9 items-center justify-center rounded-md border border-dashed border-sidebar-foreground/25 text-xs text-sidebar-foreground/80",
            props.isDropTarget && "border-primary/40 bg-primary/5 text-primary",
          )}
        >
          {props.label}
        </div>
      ) : null}
    </SortableSidebarMarker>
  );
}

/** Custom (tkstang/every-space): labels the rows another Space lists in Needs Input or Working. */
export function SidebarElsewhereMarker(props: {
  marker: "needs-input-elsewhere" | "working-elsewhere";
  label: string;
}) {
  return (
    <SortableSidebarMarker
      marker={props.marker}
      data-testid={`sidebar-${props.marker}`}
      className="pointer-events-none mx-0.5"
    >
      <div
        data-custom="sidebar-every-space"
        className="flex items-center gap-2 px-2 pt-1.5 pb-0.5 text-2xs text-sidebar-muted-foreground"
      >
        <span className="shrink-0">{props.label}</span>
        <span aria-hidden className="h-px flex-1 bg-sidebar-border" />
      </div>
    </SortableSidebarMarker>
  );
}

/**
 * Custom (tkstang/space-visitor): the gap above the open thread a held Space leaves out. While
 * Needs Input lists, it draws the hairline that closes that section, so the row sits below it.
 */
export function SidebarSpaceVisitorMarker(props: { closesNeedsInput: boolean }) {
  return (
    <SortableSidebarMarker
      marker="space-visitor"
      data-testid="sidebar-space-visitor"
      className={cn(
        "pointer-events-none relative mx-0.5 -mb-px",
        props.closesNeedsInput ? "h-3" : "h-0",
      )}
    >
      {props.closesNeedsInput ? (
        <div
          aria-hidden
          data-custom="sidebar-needs-input-divider"
          className={cn("absolute inset-x-2 top-1.5", NEEDS_INPUT_SECTION_STYLE.dividerClassName)}
        />
      ) : null}
    </SortableSidebarMarker>
  );
}

export function SidebarDragBoundary(props: {
  marker: "pinned-header" | "pinned-divider";
  label: string;
  visible: boolean;
  isDropTarget: boolean;
  /** Custom (tkstang/sidebar-attention): the hairline closing the Needs Input section above. */
  closesNeedsInput?: boolean;
}) {
  const divider = props.closesNeedsInput === true && !props.visible;
  return (
    <SortableSidebarMarker
      marker={props.marker}
      data-testid={`sidebar-${props.marker}`}
      className={cn(
        "pointer-events-none relative mx-0.5 -mb-px",
        props.visible ? "h-6" : divider ? "h-3" : "h-0",
      )}
    >
      {divider ? (
        <div
          aria-hidden
          data-custom="sidebar-needs-input-divider"
          className={cn("absolute inset-x-2 top-1.5", NEEDS_INPUT_SECTION_STYLE.dividerClassName)}
        />
      ) : null}
      {props.visible ? (
        <div className="sidebar-drag-boundary-label absolute inset-x-2 top-1 flex h-4 items-center gap-2">
          <span
            className={cn(
              "shrink-0 text-xs font-medium",
              props.isDropTarget ? "text-primary" : "text-sidebar-foreground/80",
            )}
          >
            {props.label}
          </span>
          <span
            aria-hidden
            className={cn(
              "h-px flex-1",
              props.isDropTarget ? "bg-primary/50" : "bg-sidebar-foreground/25",
            )}
          />
        </div>
      ) : null}
    </SortableSidebarMarker>
  );
}

export function SidebarSectionHeader(props: {
  marker: "needs-input-header" | "working-header" | "snoozed-header" | "settled-header";
  label: string;
  /** A muted trailing count. */
  count: number;
  className?: string;
  dragging?: boolean;
  isDropTarget?: boolean;
  toggle: { expanded: boolean; onToggle: () => void };
}) {
  const shelf =
    props.marker === "needs-input-header"
      ? "needs-input"
      : props.marker === "working-header"
        ? "working"
        : props.marker === "snoozed-header"
          ? "snoozed"
          : "settled";
  return (
    <SortableSidebarMarker
      marker={props.marker}
      data-testid={`sidebar-${props.marker}`}
      className={cn("relative mx-0.5 h-8", props.className)}
    >
      <CollapsibleSectionHeader
        data-sidebar-row={`shelf:${shelf}`}
        onClick={props.toggle.onToggle}
        expanded={props.toggle.expanded}
        tone={props.isDropTarget ? "accent" : props.dragging ? "emphasized" : "muted"}
        data-testid={`sidebar-${shelf}-shelf-toggle`}
        accessory={<span className="font-normal tabular-nums">{props.count}</span>}
      >
        {props.label}
      </CollapsibleSectionHeader>
    </SortableSidebarMarker>
  );
}
