// Client-only preferences for the custom Home page. Kept in localStorage, not server settings,
// so the official server never sees an unknown setting key.
const OPEN_HOME_ON_START_KEY = "tkstang:home:open-on-start";

export const HOME_SHORTCUT_LABEL = "⌘⇧0";

export function readOpenHomeOnStart(): boolean {
  try {
    return localStorage.getItem(OPEN_HOME_ON_START_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeOpenHomeOnStart(value: boolean): void {
  try {
    if (value) localStorage.setItem(OPEN_HOME_ON_START_KEY, "true");
    else localStorage.removeItem(OPEN_HOME_ON_START_KEY);
  } catch {}
}

/** Mod+Shift+0. Free in the 6042 default keybindings; mod+0 is zoom reset. */
export function isHomeShortcut(event: KeyboardEvent, isMac: boolean): boolean {
  const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return mod && event.shiftKey && !event.altKey && (event.code === "Digit0" || event.key === "0");
}
