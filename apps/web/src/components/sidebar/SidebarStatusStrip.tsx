import { cn } from "~/lib/utils";
import { NEEDS_INPUT_INDIGO } from "../Sidebar.logic";

/**
 * Custom (tkstang/sidebar-attention): a quiet line of attention counts across every thread,
 * whatever the selected Space shows. Display only.
 */
export function SidebarStatusStrip(props: {
  readonly workingCount: number;
  readonly needsInputCount: number;
}) {
  const { workingCount, needsInputCount } = props;
  if (workingCount === 0 && needsInputCount === 0) return null;
  return (
    <div
      data-custom="sidebar-status-strip"
      className="flex items-center gap-1.5 px-2.5 pt-1 text-2xs text-sidebar-muted-foreground tabular-nums"
    >
      {workingCount > 0 ? (
        <span className="inline-flex items-center gap-1">
          <span aria-hidden className="size-1.5 rounded-full bg-info" />
          {`${workingCount} working`}
        </span>
      ) : null}
      {workingCount > 0 && needsInputCount > 0 ? <span aria-hidden>·</span> : null}
      {needsInputCount > 0 ? (
        <span className="inline-flex items-center gap-1">
          <span aria-hidden className={cn("size-1.5 rounded-full", NEEDS_INPUT_INDIGO.dot)} />
          {`${needsInputCount} ${needsInputCount === 1 ? "needs" : "need"} input`}
        </span>
      ) : null}
    </div>
  );
}
