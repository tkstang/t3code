/**
 * Custom (not upstream): a Space is a named set of project filter keys, written through the
 * filter's own setter. The selection is stored apart and holds while the filter still has the
 * keys written for it, so a manual change reads as Custom; held keys are recomputed live.
 */

export const ALL_SPACE_ID = "all";

export interface SidebarSpace {
  readonly id: string;
  readonly name: string;
  /** Logical project group keys (`SidebarProjectSnapshot.projectKey`). */
  readonly projectKeys: ReadonlyArray<string>;
  /** A group spans environments. Keep its ID even while its hosts are offline. */
  readonly groupIds?: readonly string[];
  /** True: every pickable project that no other Space lists ("everything else"). */
  readonly rest?: boolean;
}

export type AutomationFilterMode = "show" | "hide" | "only";

/** The Space the user picked and the project scope keys last written for it. */
export interface SidebarSpaceSelection {
  readonly spaceId: string;
  readonly appliedKeys: ReadonlyArray<string>;
}

export interface SidebarSpacesState {
  readonly spaces: ReadonlyArray<SidebarSpace>;
  readonly selection: SidebarSpaceSelection | null;
  readonly automationFilter: AutomationFilterMode;
  /** Agent-launched (MCP) threads count as automations too. */
  readonly hideAgentLaunched: boolean;
  readonly swipeEnabled: boolean;
}

export const DEFAULT_SIDEBAR_SPACES_STATE: SidebarSpacesState = {
  spaces: [],
  selection: null,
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
    const groupIds = sanitizeKeys(space.groupIds);
    spaces.push({
      id,
      name,
      projectKeys: sanitizeKeys(space.projectKeys),
      ...(groupIds.length && !space.rest ? { groupIds } : {}),
      ...(space.rest === true ? { rest: true } : {}),
    });
  }
  const rawSelection =
    raw.selection && typeof raw.selection === "object"
      ? (raw.selection as Record<string, unknown>)
      : null;
  const selection =
    rawSelection !== null &&
    typeof rawSelection.spaceId === "string" &&
    seen.has(rawSelection.spaceId)
      ? { spaceId: rawSelection.spaceId, appliedKeys: sanitizeKeys(rawSelection.appliedKeys) }
      : null;
  return {
    spaces,
    selection,
    automationFilter: isAutomationFilterMode(raw.automationFilter)
      ? raw.automationFilter
      : DEFAULT_SIDEBAR_SPACES_STATE.automationFilter,
    hideAgentLaunched: raw.hideAgentLaunched === true,
    swipeEnabled: raw.swipeEnabled !== false,
  };
}

/**
 * The project scope keys a Space selects. `pickableKeys` are the keys the project
 * filter can show now; a "rest" Space is computed from them (and may be empty), while a
 * listed Space keeps keys whose project has not loaded yet so the scope survives a slow host.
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
  return pickableKeys.filter((key) => !claimed.has(key));
}

const EMPTY_SPACE_KEY_PREFIX = "space-empty:";

/**
 * The keys written to the project filter for a Space. An empty scope means All upstream, so
 * a Space with no projects writes a key no project has; the sidebar then lists nothing.
 */
export function spaceSelectionKeys(
  space: SidebarSpace,
  spaces: ReadonlyArray<SidebarSpace>,
  pickableKeys: ReadonlyArray<string>,
): string[] {
  const keys = resolveSpaceScopeKeys(space, spaces, pickableKeys);
  return keys.length > 0 ? keys : [`${EMPTY_SPACE_KEY_PREFIX}${space.id}`];
}

export function isEmptySpaceScope(keys: ReadonlyArray<string>): boolean {
  return keys.length === 1 && keys[0]!.startsWith(EMPTY_SPACE_KEY_PREFIX);
}

interface SpaceRevealGroup {
  readonly projectKey: string;
  readonly memberProjectRefs: ReadonlyArray<{
    readonly environmentId: string;
    readonly projectId: string;
  }>;
}

export interface HeldSpaceReveal<G> {
  /** The scope the sidebar reads and lists: never All while a Space is held. */
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  /** The out-of-Space project added only to list the open thread; its other rows stay hidden. */
  readonly revealProjectKey: string | null;
  /** Folders for the folder layout, or null to keep the sidebar's own. */
  readonly folderGroups: ReadonlyArray<G> | null;
  /** The revealed project's folder, which is never kept open while empty. */
  readonly revealFolderKey: string | null;
}

const NO_PROJECT_KEYS: ReadonlySet<string> = new Set();

/**
 * The scope and folders of a held Space. The project filter reads an empty Space as All, so it
 * gets an explicit empty scope here: older-Settled paging, drafts and folders then read nothing.
 * A thread opened from outside the Space adds its project to the scope and to the folders.
 */
export function resolveHeldSpaceReveal<G extends SpaceRevealGroup>(input: {
  readonly spaceIsEmpty: boolean;
  /** The project filter's scope: null (All) for an empty Space or before projects load. */
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  /** The Space's own project groups, as the project filter resolves them. */
  readonly spaceProjectGroups: ReadonlyArray<G>;
  readonly allProjectGroups: ReadonlyArray<G>;
  /** `${environmentId}:${projectId}` of the open thread. */
  readonly routeProjectKey: string | null;
}): HeldSpaceReveal<G> {
  const base = input.spaceIsEmpty ? NO_PROJECT_KEYS : input.scopedProjectKeys;
  const revealProjectKey =
    input.routeProjectKey !== null && base !== null && !base.has(input.routeProjectKey)
      ? input.routeProjectKey
      : null;
  const revealGroup =
    revealProjectKey === null
      ? undefined
      : input.allProjectGroups.find((group) =>
          group.memberProjectRefs.some(
            (ref) => `${ref.environmentId}:${ref.projectId}` === revealProjectKey,
          ),
        );
  return {
    scopedProjectKeys:
      revealProjectKey === null || base === null ? base : new Set([...base, revealProjectKey]),
    revealProjectKey,
    folderGroups:
      !input.spaceIsEmpty && revealGroup === undefined
        ? null
        : [
            ...(input.spaceIsEmpty ? [] : input.spaceProjectGroups),
            ...(revealGroup === undefined ? [] : [revealGroup]),
          ],
    revealFolderKey: revealGroup?.projectKey ?? null,
  };
}

function sameKeySet(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((key) => set.has(key));
}

/** The selected Space while the project filter still holds the keys written for it. */
export function resolveHeldSelection(
  state: Pick<SidebarSpacesState, "spaces" | "selection">,
  persistedScopeKeys: ReadonlyArray<string>,
): { readonly space: SidebarSpace; readonly appliedKeys: ReadonlyArray<string> } | null {
  const { selection } = state;
  if (selection === null || !sameKeySet(selection.appliedKeys, persistedScopeKeys)) return null;
  const space = state.spaces.find((candidate) => candidate.id === selection.spaceId);
  return space === undefined ? null : { space, appliedKeys: selection.appliedKeys };
}

/**
 * The pill to mark: the held selection; else All for an empty filter; else a listed Space whose
 * stored keys equal the filter's (compared as stored, so an unavailable host cannot make two
 * Spaces look alike); else null, a Custom filter.
 */
export function resolveActiveSpaceId(
  state: Pick<SidebarSpacesState, "spaces" | "selection">,
  persistedScopeKeys: ReadonlyArray<string>,
): string | null {
  const held = resolveHeldSelection(state, persistedScopeKeys);
  if (held !== null) return held.space.id;
  if (persistedScopeKeys.length === 0) return ALL_SPACE_ID;
  const match = state.spaces.find(
    (space) =>
      !space.rest &&
      !space.groupIds?.length &&
      space.projectKeys.length > 0 &&
      sameKeySet(space.projectKeys, persistedScopeKeys),
  );
  return match?.id ?? null;
}

/**
 * Keys to write so the held Space follows its projects live (a project connects, is created,
 * or another Space claims it), or null when nothing changes. Nothing is written before any
 * project has loaded, so startup does not flash an empty Space.
 */
export function planSpaceSync(
  state: Pick<SidebarSpacesState, "spaces" | "selection">,
  persistedScopeKeys: ReadonlyArray<string>,
  pickableKeys: ReadonlyArray<string>,
): string[] | null {
  if (pickableKeys.length === 0) return null;
  const held = resolveHeldSelection(state, persistedScopeKeys);
  if (held === null) return null;
  const desired = spaceSelectionKeys(held.space, state.spaces, pickableKeys);
  return sameKeySet(desired, held.appliedKeys) ? null : desired;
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
  /** Set by a gesture's first event: a vertical gesture never becomes a swipe. */
  readonly axis: "x" | "y" | null;
  /** Fired this gesture; ignore events until a quiet gap. */
  readonly locked: boolean;
}

export const INITIAL_SWIPE_TRACKER: SwipeTracker = {
  accumulated: 0,
  lastAt: 0,
  axis: null,
  locked: false,
};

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
  // The first event decides the gesture's axis; a list scroll that drifts sideways stays a scroll.
  const axis =
    base.axis ??
    (Math.abs(sample.deltaX) > Math.abs(sample.deltaY) ? ("x" as const) : ("y" as const));
  if (base.locked || axis === "y") {
    return { tracker: { ...base, axis, lastAt: sample.timeStamp }, move: 0 };
  }
  const accumulated = base.accumulated + sample.deltaX;
  if (Math.abs(accumulated) >= options.threshold) {
    return {
      tracker: { accumulated: 0, lastAt: sample.timeStamp, axis, locked: true },
      move: accumulated > 0 ? 1 : -1,
    };
  }
  return { tracker: { accumulated, lastAt: sample.timeStamp, axis, locked: false }, move: 0 };
}

export interface SpaceRow {
  readonly environmentId: string;
  readonly projectId: string;
  readonly group?: { readonly id: string } | null | undefined;
}

// The saved project filter contains only whole projects. Widening that filter to
// a group's projects would also admit every unrelated thread in those projects.
export function spaceMembership(
  space: SidebarSpace,
  spaces: readonly SidebarSpace[],
  projects: ReadonlySet<string> | null,
) {
  const groups = new Set(space.rest ? spaces.flatMap((s) => s.groupIds ?? []) : space.groupIds);
  const includes = (row: SpaceRow) => {
    const group = !!row.group && groups.has(row.group.id);
    const project = projects?.has(`${row.environmentId}:${row.projectId}`) ?? false;
    return space.rest ? project && !group : project || group;
  };
  return { includes, hasGroups: !space.rest && groups.size > 0, filtersGroups: groups.size > 0 };
}
