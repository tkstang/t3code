import { Maximize2Icon, Minimize2Icon, SquareIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { SPLIT_COPY } from "./copy";

/**
 * At the end of every pane's header: expand the pane over the whole split, and close it. While a
 * pane is expanded: go back to the grid, or close the other panes and keep this thread alone.
 */
export function SplitPaneControls(
  props:
    | { readonly onExpand: () => void; readonly onClose: () => void }
    | { readonly onBackToGrid: () => void; readonly onCloseOthers: () => void },
) {
  return (
    <div className="flex shrink-0 items-center gap-0.5 [-webkit-app-region:no-drag]">
      {"onBackToGrid" in props ? (
        <>
          <PaneControl label={SPLIT_COPY.backToGrid} onClick={props.onBackToGrid}>
            <Minimize2Icon />
          </PaneControl>
          <PaneControl label={SPLIT_COPY.closeOthers} onClick={props.onCloseOthers}>
            <SquareIcon />
          </PaneControl>
        </>
      ) : (
        <>
          <PaneControl label={SPLIT_COPY.expandPane} onClick={props.onExpand}>
            <Maximize2Icon />
          </PaneControl>
          <PaneControl label={SPLIT_COPY.closePane} onClick={props.onClose}>
            <XIcon />
          </PaneControl>
        </>
      )}
    </div>
  );
}

function PaneControl(props: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button variant="ghost" size="icon-xs" aria-label={props.label} onClick={props.onClick}>
          {props.children}
        </Button>
      }
      label={props.label}
      side="bottom"
    />
  );
}
