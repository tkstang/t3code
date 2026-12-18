// Custom (tkstang/space-window): the header of a Space window's sidebar.
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";

/** The Space's name, in place of the brand and history buttons, clear of the window buttons. */
export function SpaceWindowTitle({ name }: { readonly name: string }) {
  return (
    <div
      className={cn(
        "relative flex h-[var(--workspace-topbar-height)] shrink-0 items-center pr-3",
        isElectron && "drag-region",
      )}
      data-custom="space-window-title"
    >
      <span className="ml-[var(--workspace-controls-left)] min-w-0 truncate pl-3 text-sm font-medium text-sidebar-foreground">
        {name}
      </span>
    </div>
  );
}
