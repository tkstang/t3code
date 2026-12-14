import { EyeOffIcon } from "lucide-react";

/** Custom (tkstang/sidebar-attention): marks a hidden row a Filters toggle brought back. */
export function HiddenRowMarker() {
  return (
    <span
      data-custom="sidebar-hidden-marker"
      className="inline-flex shrink-0 items-center gap-0.5 text-3xs text-muted-foreground"
    >
      <EyeOffIcon aria-hidden className="size-3" />
      hidden
    </span>
  );
}
