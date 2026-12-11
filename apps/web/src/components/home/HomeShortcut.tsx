import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { isHomeShortcut } from "./homePreferences";

/**
 * Opens Home on Mod+Shift+0. A plain window listener, not a T3 keybinding command: commands are a
 * contract enum the official server validates, so a new one would need a server change.
 */
export function HomeShortcut() {
  const navigate = useNavigate();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keydown listener for the Home shortcut
  useEffect(() => {
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isHomeShortcut(event, isMac)) return;
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("[data-keybinding-capture]")
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      void navigate({ to: "/home" });
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [navigate]);
  return null;
}
