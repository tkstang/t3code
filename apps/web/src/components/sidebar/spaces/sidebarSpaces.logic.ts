/**
 * Custom (not upstream): a Space is a named set of the project filter's scope keys, written
 * through the filter's own setter so archived, missing and multi-host projects resolve as
 * before. The active Space is derived from the scope, never stored.
 */

export const ALL_SPACE_ID = "all";

export interface SidebarSpace {
  readonly id: string;
  readonly name: string;
  /** Logical project group keys (`SidebarProjectSnapshot.projectKey`). */
  readonly projectKeys: ReadonlyArray<string>;
  /** True: every pickable project that no other Space lists ("everything else"). */
  readonly rest?: boolean;
}

export type AutomationFilterMode = "show" | "hide" | "only";

export interface SidebarSpacesState {
  readonly spaces: ReadonlyArray<SidebarSpace>;
  readonly automationFilter: AutomationFilterMode;
  /** Agent-launched (MCP) threads count as automations too. */
  readonly hideAgentLaunched: boolean;
  readonly swipeEnabled: boolean;
}

export const DEFAULT_SIDEBAR_SPACES_STATE: SidebarSpacesState = {
  spaces: [],
  automationFilter: "show",
  hideAgentLaunched: false,
  swipeEnabled: true,
};

const isAutomationFilterMode = (value: unknown): value is AutomationFilterMode =>
  value === "show" || value === "hide" || value === "only";

function sanitizeKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(value.filter((entry): entry is string => typeof entry === "string" && entry !== "")),
  ];
}

/** Read stored state leniently: a bad entry drops alone instead of resetting everything. */
export function sanitizeSidebarSpacesState(value: unknown): SidebarSpacesState {
  if (!value || typeof value !== "object") return DEFAULT_SIDEBAR_SPACES_STATE;
  const raw = value as Record<string, unknown>;
  const seen = new Set<string>();
  const spaces: SidebarSpace[] = [];
  for (const entry of Array.isArray(raw.spaces) ? raw.spaces : []) {
    if (!entry || typeof entry !== "object") continue;
    const space = entry as Record<string, unknown>;
    const id = typeof space.id === "string" ? space.id.trim() : "";
    const name = typeof space.name === "string" ? space.name.trim() : "";
    if (id === "" || id === ALL_SPACE_ID || name === "" || seen.has(id)) continue;
    seen.add(id);
    spaces.push({
      id,
      name,
      projectKeys: sanitizeKeys(space.projectKeys),
      ...(space.rest === true ? { rest: true } : {}),
    });
  }
  return {
    spaces,
    automationFilter: isAutomationFilterMode(raw.automationFilter)
      ? raw.automationFilter
      : DEFAULT_SIDEBAR_SPACES_STATE.automationFilter,
    hideAgentLaunched: raw.hideAgentLaunched === true,
    swipeEnabled: raw.swipeEnabled !== false,
  };
}

/**
 * The project scope keys a Space selects. `pickableKeys` are the keys the project
 * filter can show now; a "rest" Space is computed from them, while a listed Space keeps
 * keys whose project has not loaded yet so the scope survives a slow environment.
 */
export function resolveSpaceScopeKeys(
  space: SidebarSpace,
  spaces: ReadonlyArray<SidebarSpace>,
  pickableKeys: ReadonlyArray<string>,
): string[] {
  if (!space.rest) return [...space.projectKeys];
  const claimed = new Set(
    spaces.filter((other) => other.id !== space.id && !other.rest).flatMap((o) => o.projectKeys),
  );
  const rest = pickableKeys.filter((key) => !claimed.has(key));
  // Every project is claimed: an empty scope would read as All, so keep an impossible key.
  return rest.length > 0 ? rest : [`space-empty:${space.id}`];
}

function sameKeySet(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((key) => set.has(key));
}

/** The Space the current project scope matches: "all", a Space id, or null for a custom filter. */
export function resolveActiveSpaceId(
  spaces: ReadonlyArray<SidebarSpace>,
  scopeKeys: ReadonlyArray<string>,
  pickableKeys: ReadonlyArray<string>,
): string | null {
  if (scopeKeys.length === 0) return ALL_SPACE_ID;
  // Unloaded keys are kept in the stored scope but the sidebar resolves them away, so
  // compare against the keys that resolve too.
  const pickable = new Set(pickableKeys);
  const resolvable = (keys: ReadonlyArray<string>) => keys.filter((key) => pickable.has(key));
  const current = resolvable(scopeKeys);
  for (const space of spaces) {
    const keys = resolveSpaceScopeKeys(space, spaces, pickableKeys);
    if (sameKeySet(keys, scopeKeys) || sameKeySet(resolvable(keys), current)) return space.id;
  }
  return null;
}

/**
 * The Space a swipe or shortcut moves to. Order is All, then Spaces in list order.
 * Like Arc it stops at either end. A custom filter (null) steps to All going back and
 * to the first Space going forward.
 */
export function stepSpace(
  spaces: ReadonlyArray<SidebarSpace>,
  activeId: string | null,
  direction: -1 | 1,
): string | null {
  const order = [ALL_SPACE_ID, ...spaces.map((space) => space.id)];
  if (activeId === null) return direction < 0 ? ALL_SPACE_ID : (order[1] ?? null);
  const index = order.indexOf(activeId);
  if (index < 0) return ALL_SPACE_ID;
  const next = order[index + direction];
  return next === undefined || next === activeId ? null : next;
}

export function makeSpaceId(name: string, existing: ReadonlyArray<SidebarSpace>): string {
  const base =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "space";
  const taken = new Set([ALL_SPACE_ID, ...existing.map((space) => space.id)]);
  if (!taken.has(base)) return base;
  let suffix = 2;
  while (taken.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

/**
 * Chromium gives pages no swipe event, so a two-finger swipe is read from wheel deltaX:
 * fire once per gesture, then wait for the momentum tail to go quiet.
 */
export interface SwipeTracker {
  readonly accumulated: number;
  readonly lastAt: number;
  /** Fired this gesture; ignore events until a quiet gap. */
  readonly locked: boolean;
}

export const INITIAL_SWIPE_TRACKER: SwipeTracker = { accumulated: 0, lastAt: 0, locked: false };

export interface SwipeOptions {
  /** Pixels of horizontal delta that make one swipe. */
  readonly threshold: number;
  /** A gap this long (ms) ends a gesture, including its momentum tail. */
  readonly quietMs: number;
}

const DEFAULT_SWIPE_OPTIONS: SwipeOptions = { threshold: 140, quietMs: 220 };

export interface SwipeSample {
  readonly deltaX: number;
  readonly deltaY: number;
  readonly timeStamp: number;
}

/**
 * Feed one wheel event. Returns the next tracker and the direction to move:
 * 1 for a swipe left (fingers move left, content would scroll right: next Space),
 * -1 for a swipe right (previous Space), 0 for no move.
 */
export function trackSwipe(
  tracker: SwipeTracker,
  sample: SwipeSample,
  options: SwipeOptions = DEFAULT_SWIPE_OPTIONS,
): { readonly tracker: SwipeTracker; readonly move: -1 | 0 | 1 } {
  const gapEnded = sample.timeStamp - tracker.lastAt > options.quietMs;
  const base: SwipeTracker = gapEnded ? { ...INITIAL_SWIPE_TRACKER } : tracker;
  if (base.locked) {
    return { tracker: { ...base, lastAt: sample.timeStamp }, move: 0 };
  }
  // A mostly vertical event is a list scroll; it neither adds nor starts a swipe.
  if (Math.abs(sample.deltaX) <= Math.abs(sample.deltaY)) {
    return { tracker: { ...base, accumulated: 0, lastAt: sample.timeStamp }, move: 0 };
  }
  const accumulated = base.accumulated + sample.deltaX;
  if (Math.abs(accumulated) >= options.threshold) {
    return {
      tracker: { accumulated: 0, lastAt: sample.timeStamp, locked: true },
      move: accumulated > 0 ? 1 : -1,
    };
  }
  return { tracker: { accumulated, lastAt: sample.timeStamp, locked: false }, move: 0 };
}
