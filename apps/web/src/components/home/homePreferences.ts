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

// Set once the index route has made its startup decision in this page load, whatever it was.
let startupDecisionMade = false;

export function markHomeStartupHandled(): void {
  startupDecisionMade = true;
}

export function isHomeStartupHandled(): boolean {
  return startupDecisionMade;
}

/**
 * "Open on start" applies to app startup only: the index route on the session's first history
 * entry (TanStack's `__TSR_index` 0), and only the first time the index route decides. Returning
 * to `/` later pushes a new entry, so it keeps the normal draft landing.
 */
export function isAppStartupLocation(input: {
  readonly enabled: boolean;
  readonly handled: boolean;
  readonly historyIndex: number | undefined;
}): boolean {
  return input.enabled && !input.handled && (input.historyIndex ?? 0) === 0;
}

/**
 * What the index route does at startup. Home only replaces the draft landing when a project
 * exists, so the no-projects setup screen is never hidden; until projects are known it waits.
 */
export function homeStartupAction(input: {
  readonly startup: boolean;
  readonly hasProjects: boolean;
  readonly bootstrapped: boolean;
}): "home" | "wait" | "landing" {
  if (!input.startup) return "landing";
  if (input.hasProjects) return "home";
  return input.bootstrapped ? "landing" : "wait";
}

/** Mod+Shift+0. Free in the 6042 default keybindings; mod+0 is zoom reset. */
export function isHomeShortcut(event: KeyboardEvent, isMac: boolean): boolean {
  const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return mod && event.shiftKey && !event.altKey && (event.code === "Digit0" || event.key === "0");
}
