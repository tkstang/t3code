/**
 * Custom (not upstream): a Space is a named set of project filter keys, written through the
 * filter's own setter. The selection is stored apart and holds while the filter still has the
 * keys written for it, so a manual change reads as Custom; held keys are recomputed live.
 */

export const ALL_SPACE_ID = "all";
/** The built-in Automations pill. Its colon keeps it apart from any id `makeSpaceId` makes. */
export const AUTOMATIONS_SPACE_ID = "builtin:automations";

export interface SidebarSpace {
  readonly id: string;
  readonly name: string;
  /** Logical project group keys (`SidebarProjectSnapshot.projectKey`). */
  readonly projectKeys: ReadonlyArray<string>;
  /** A group spans environments. Keep its ID even while its hosts are offline. */
  readonly groupIds?: readonly string[];
  /**
   * Single threads listed directly, stored as scoped thread keys (`${environmentId}:${threadId}`)
   * but matched by thread id alone, so a draft or thread that changes machine stays listed.
   */
  readonly threadKeys?: readonly string[];
  /** True: every pickable project that no other Space lists ("everything else"). */
  readonly rest?: boolean;
}

export type HiddenRuleTarget = "project" | "thread";
export type HiddenRuleAction = "hide" | "automation";

/** A regular expression tested against a project's display name or a thread's title. */
export interface HiddenRule {
  readonly id: string;
  readonly target: HiddenRuleTarget;
  readonly pattern: string;
  readonly caseSensitive: boolean;
  readonly enabled: boolean;
  /** `automation` files matching threads (or every thread of a matching project) as automations. */
  readonly action: HiddenRuleAction;
}

/** The Space the user picked and the project scope keys last written for it. */
export interface SidebarSpaceSelection {
  readonly spaceId: string;
  readonly appliedKeys: ReadonlyArray<string>;
}

export interface SidebarSpacesState {
  readonly spaces: ReadonlyArray<SidebarSpace>;
  readonly selection: SidebarSpaceSelection | null;
  readonly swipeEnabled: boolean;
  readonly hiddenRules: ReadonlyArray<HiddenRule>;
  /** Projects hidden one by one, by `${environmentId}:${projectId}`, so a rename keeps them hidden. */
  readonly hiddenProjectKeys: ReadonlyArray<string>;
  /** Threads hidden one by one, by scoped thread key. */
  readonly hiddenThreadKeys: ReadonlyArray<string>;
  /** Filters: bring hidden rows back, dimmed. */
  readonly showHiddenThreads: boolean;
  readonly showHiddenProjects: boolean;
  readonly showAutomations: boolean;
  /** Filters: list rows waiting on the user, or working, from every Space in the held one. */
  readonly needsInputEverySpace: boolean;
  readonly workingEverySpace: boolean;
  /** The built-in Automations pill at the end of the Space bar. */
  readonly automationsSpaceEnabled: boolean;
  /** Sidebar-only environment names, by environment id. Pickers and settings keep the real name. */
  readonly environmentNicknames: Readonly<Record<string, string>>;
}

export const DEFAULT_SIDEBAR_SPACES_STATE: SidebarSpacesState = {
  spaces: [],
  selection: null,
  swipeEnabled: true,
  hiddenRules: [],
  hiddenProjectKeys: [],
  hiddenThreadKeys: [],
  showHiddenThreads: false,
  showHiddenProjects: false,
  showAutomations: false,
  needsInputEverySpace: false,
  workingEverySpace: false,
  automationsSpaceEnabled: true,
  environmentNicknames: {},
};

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
    const threadKeys = sanitizeKeys(space.threadKeys);
    spaces.push({
      id,
      name,
      projectKeys: sanitizeKeys(space.projectKeys),
      ...(groupIds.length && !space.rest ? { groupIds } : {}),
      ...(threadKeys.length && !space.rest ? { threadKeys } : {}),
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
    (seen.has(rawSelection.spaceId) || rawSelection.spaceId === AUTOMATIONS_SPACE_ID)
      ? { spaceId: rawSelection.spaceId, appliedKeys: sanitizeKeys(rawSelection.appliedKeys) }
      : null;
  return {
    spaces,
    selection,
    swipeEnabled: raw.swipeEnabled !== false,
    hiddenRules: sanitizeHiddenRules(raw.hiddenRules),
    hiddenProjectKeys: sanitizeKeys(raw.hiddenProjectKeys),
    hiddenThreadKeys: sanitizeKeys(raw.hiddenThreadKeys),
    showHiddenThreads: raw.showHiddenThreads === true,
    showHiddenProjects: raw.showHiddenProjects === true,
    // Replaces the old Show / Hide / Only automation filter: only "show" kept automations listed.
    showAutomations:
      typeof raw.showAutomations === "boolean"
        ? raw.showAutomations
        : raw.automationFilter === "show",
    needsInputEverySpace: raw.needsInputEverySpace === true,
    workingEverySpace: raw.workingEverySpace === true,
    automationsSpaceEnabled: raw.automationsSpaceEnabled !== false,
    environmentNicknames: sanitizeEnvironmentNicknames(raw.environmentNicknames),
  };
}

function sanitizeHiddenRules(value: unknown): HiddenRule[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((entry): HiddenRule[] => {
    if (!entry || typeof entry !== "object") return [];
    const rule = entry as Record<string, unknown>;
    if (typeof rule.id !== "string" || rule.id === "" || seen.has(rule.id)) return [];
    if (typeof rule.pattern !== "string") return [];
    seen.add(rule.id);
    return [
      {
        id: rule.id,
        target: rule.target === "project" ? "project" : "thread",
        pattern: rule.pattern,
        caseSensitive: rule.caseSensitive === true,
        enabled: rule.enabled !== false,
        action: rule.action === "automation" ? "automation" : "hide",
      },
    ];
  });
}

function sanitizeEnvironmentNicknames(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const nicknames: Record<string, string> = {};
  for (const [environmentId, nickname] of Object.entries(value)) {
    if (typeof nickname !== "string" || nickname.trim() === "") continue;
    nicknames[environmentId] = nickname.trim();
  }
  return nicknames;
}

/** The sidebar's name for an environment: its nickname, or the real label when it has none. */
export function resolveEnvironmentNickname(
  nicknames: Readonly<Record<string, string>>,
  environmentId: string,
  label: string,
): string {
  return nicknames[environmentId]?.trim() || label;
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
  return keys.length === 1 && isEmptySpaceKey(keys[0]!);
}

/** The placeholder an empty Space writes, which no project has. */
export function isEmptySpaceKey(key: string): boolean {
  return key.startsWith(EMPTY_SPACE_KEY_PREFIX);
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
  state: Pick<SidebarSpacesState, "spaces" | "selection"> &
    Partial<Pick<SidebarSpacesState, "automationsSpaceEnabled">>,
  persistedScopeKeys: ReadonlyArray<string>,
): string | null {
  const held = resolveHeldSelection(state, persistedScopeKeys);
  if (held !== null) return held.space.id;
  if (isAutomationsSpaceHeld(state, persistedScopeKeys)) return AUTOMATIONS_SPACE_ID;
  if (persistedScopeKeys.length === 0) return ALL_SPACE_ID;
  const match = state.spaces.find(
    (space) =>
      !space.rest &&
      !spaceHasRowMembers(space) &&
      space.projectKeys.length > 0 &&
      sameKeySet(space.projectKeys, persistedScopeKeys),
  );
  return match?.id ?? null;
}

/**
 * The Automations pill is held while it is on, picked, and the project filter is still All:
 * it lists automations across every project, so it writes no scope of its own.
 */
export function isAutomationsSpaceHeld(
  state: Pick<SidebarSpacesState, "selection"> &
    Partial<Pick<SidebarSpacesState, "automationsSpaceEnabled">>,
  persistedScopeKeys: ReadonlyArray<string>,
): boolean {
  return (
    state.automationsSpaceEnabled !== false &&
    state.selection?.spaceId === AUTOMATIONS_SPACE_ID &&
    persistedScopeKeys.length === 0
  );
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
 * The Space a swipe or shortcut moves to. Order is All, then Spaces in list order, then the
 * Automations pill when it is on. Like Arc it stops at either end. A custom filter (null) steps
 * to All going back and to the first Space going forward.
 */
export function stepSpace(
  spaces: ReadonlyArray<SidebarSpace>,
  activeId: string | null,
  direction: -1 | 1,
  includeAutomations = false,
): string | null {
  const order = spaceOrder(spaces, includeAutomations);
  if (activeId === null) return direction < 0 ? ALL_SPACE_ID : (order[1] ?? null);
  const index = order.indexOf(activeId);
  if (index < 0) return ALL_SPACE_ID;
  const next = order[index + direction];
  return next === undefined || next === activeId ? null : next;
}

/** Pill order for swipes and shortcuts: All, the Spaces, then Automations when it is on. */
export function spaceOrder(
  spaces: ReadonlyArray<SidebarSpace>,
  includeAutomations: boolean,
): string[] {
  return [
    ALL_SPACE_ID,
    ...spaces.map((space) => space.id),
    ...(includeAutomations ? [AUTOMATIONS_SPACE_ID] : []),
  ];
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
  /** A thread shell's id. Without it (or `threadId`), only project and group membership apply. */
  readonly id?: string;
  /** A draft's thread id, which the thread keeps when it is sent. */
  readonly threadId?: string;
}

/** The thread id of a scoped thread key. Environment ids hold no colon (`parseScopedThreadKey`). */
export function threadIdOfKey(key: string): string {
  return key.slice(key.indexOf(":") + 1);
}

/** Whether a Space lists this thread directly, on any machine. */
export function spaceListsThread(space: SidebarSpace, threadKey: string): boolean {
  const id = threadIdOfKey(threadKey);
  return space.threadKeys?.some((key) => threadIdOfKey(key) === id) ?? false;
}

/** Add a thread, or remove it however its key was stored, so one id is never listed twice. */
export function toggleThreadKey(keys: readonly string[], threadKey: string): string[] {
  const id = threadIdOfKey(threadKey);
  const others = keys.filter((key) => threadIdOfKey(key) !== id);
  return others.length < keys.length ? others : [...keys, threadKey];
}

/** A Space listing members row by row (groups or single threads), not only whole projects. */
export function spaceHasRowMembers(space: SidebarSpace): boolean {
  return !!space.groupIds?.length || !!space.threadKeys?.length;
}

/** The held Space lists nothing: no projects, groups or single threads ("No projects"). */
export function isHeldSpaceEmpty(
  held: { readonly space: SidebarSpace; readonly appliedKeys: ReadonlyArray<string> } | null,
): boolean {
  return held !== null && !spaceHasRowMembers(held.space) && isEmptySpaceScope(held.appliedKeys);
}

// The saved project filter contains only whole projects. Widening that filter to
// a group's or a thread's project would also admit every unrelated thread in it.
export function spaceMembership(
  space: SidebarSpace,
  spaces: readonly SidebarSpace[],
  projects: ReadonlySet<string> | null,
) {
  const claimers = space.rest ? spaces : [space];
  const groups = new Set(claimers.flatMap((s) => s.groupIds ?? []));
  const threads = new Set(claimers.flatMap((s) => s.threadKeys ?? []).map(threadIdOfKey));
  const includes = (row: SpaceRow) => {
    const id = row.id ?? row.threadId;
    const claimed =
      (!!row.group && groups.has(row.group.id)) || (id !== undefined && threads.has(id));
    const project = projects?.has(`${row.environmentId}:${row.projectId}`) ?? false;
    return space.rest ? project && !claimed : project || claimed;
  };
  const rowMembers = groups.size + threads.size > 0;
  // filtersGroups: rows are checked one by one, so server Settled totals per project don't apply.
  return { includes, hasRowMembers: !space.rest && rowMembers, filtersGroups: rowMembers };
}

/**
 * A Space with row members lists them from any project: widen the scope and the folders to the
 * projects that hold a loaded, unarchived member. An archived member never lists, so its project
 * would only add an empty folder. Rows are still checked one by one after partitioning.
 */
export function resolveRowMemberScope<G extends SpaceRevealGroup>(input: {
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  readonly threads: readonly (SpaceRow & { readonly archivedAt?: string | null })[];
  readonly includes: (row: SpaceRow) => boolean;
  readonly allProjectGroups: readonly G[];
}): { readonly scopedProjectKeys: ReadonlySet<string>; readonly folderGroups: readonly G[] } {
  const keys = new Set(input.scopedProjectKeys);
  for (const thread of input.threads) {
    if (!thread.archivedAt && input.includes(thread)) {
      keys.add(`${thread.environmentId}:${thread.projectId}`);
    }
  }
  return {
    scopedProjectKeys: keys,
    folderGroups: input.allProjectGroups.filter((group) =>
      group.memberProjectRefs.some((ref) => keys.has(`${ref.environmentId}:${ref.projectId}`)),
    ),
  };
}

/**
 * Custom (tkstang/space-visitor): the open thread a held Space leaves out, listed on its own
 * below Needs Input instead of in its folder and group, whether a Space switch, history, a link
 * or the palette brought it there. Unspaced never lists one, and search lists matches in place.
 */
export function resolveSpaceVisitor<T extends SpaceRow>(input: {
  readonly includes: ((row: SpaceRow) => boolean) | null;
  readonly revealOpenThread: boolean;
  readonly isSearching: boolean;
  readonly routeThread: T | undefined;
}): T | undefined {
  const { includes, routeThread } = input;
  if (includes === null || !input.revealOpenThread || input.isSearching) return undefined;
  return routeThread !== undefined && !includes(routeThread) ? routeThread : undefined;
}

/**
 * Threads waiting on the user in each Space, by Space id, for the Space bar's badges. A thread
 * counts where the Space's own view would list it: the held Space's membership, without the rows
 * the automation filter hides.
 */
export function countSpaceNeedsInput(input: {
  readonly spaces: readonly SidebarSpace[];
  readonly pickableKeys: readonly string[];
  /** `${environmentId}:${projectId}` of each member of a project group key, as the filter resolves it. */
  readonly memberProjectKeys: (groupKey: string) => readonly string[];
  /** Every thread in Needs Input, across all Spaces. */
  readonly threads: readonly (SpaceRow & { readonly key: string })[];
  /** Keys the sidebar's filters take out of every Space. */
  readonly hiddenKeys: ReadonlySet<string>;
  /** Automation threads, for the Automations pill, which ignores the filters. Omit when it is off. */
  readonly automationKeys?: ReadonlySet<string> | undefined;
}): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  const { automationKeys } = input;
  if (automationKeys !== undefined) {
    counts.set(
      AUTOMATIONS_SPACE_ID,
      input.threads.filter((thread) => automationKeys.has(thread.key)).length,
    );
  }
  const threads = input.threads.filter((thread) => !input.hiddenKeys.has(thread.key));
  for (const space of input.spaces) {
    const includes = resolveSpaceRowMembership({ ...input, space });
    counts.set(space.id, threads.filter(includes).length);
  }
  return counts;
}

/**
 * Whether a Space's own view lists a row, from the project groups that have loaded: the Space's
 * scope keys resolved to their member projects, then `spaceMembership`.
 */
export function resolveSpaceRowMembership(input: {
  readonly space: SidebarSpace;
  readonly spaces: readonly SidebarSpace[];
  readonly pickableKeys: readonly string[];
  /** `${environmentId}:${projectId}` of each member of a project group key, as the filter resolves it. */
  readonly memberProjectKeys: (groupKey: string) => readonly string[];
}): (row: SpaceRow) => boolean {
  const keys = resolveSpaceScopeKeys(input.space, input.spaces, input.pickableKeys);
  const projectKeys = keys.flatMap(input.memberProjectKeys);
  // The sidebar reads a scope with no loaded project, like an empty Space, as no projects.
  const projects = projectKeys.length === 0 ? null : new Set(projectKeys);
  return spaceMembership(input.space, input.spaces, projects).includes;
}

/** Each Space's row membership, in Space order, from the project groups that have loaded. */
export function resolveSpaceMemberships(
  spaces: readonly SidebarSpace[],
  groups: ReadonlyArray<{
    readonly projectKey: string;
    readonly memberProjectRefs: ReadonlyArray<{
      readonly environmentId: string;
      readonly projectId: string;
    }>;
  }>,
): ReadonlyArray<(row: SpaceRow) => boolean> {
  const pickableKeys = groups.map((group) => group.projectKey);
  const members = new Map(
    groups.map((group) => [
      group.projectKey,
      group.memberProjectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`),
    ]),
  );
  return spaces.map((space) =>
    resolveSpaceRowMembership({
      space,
      spaces,
      pickableKeys,
      memberProjectKeys: (key) => members.get(key) ?? [],
    }),
  );
}

/**
 * A section's rows in the held Space, then the rows it leaves out that list in the same section in
 * another Space: grouped by the first Space that lists them, in Space order (rows in no Space
 * last), each group newest send first as `everySpace` lists them.
 */
export function appendEverySpaceRows<T extends SpaceRow>(input: {
  /** The section as the held Space lists it. */
  readonly listed: readonly T[];
  /** The same section across every Space, newest send first. */
  readonly everySpace: readonly T[];
  /** Every row the held Space lists, in any section, which must not list twice. */
  readonly shownKeys: ReadonlySet<string>;
  /** Rows the filters take out of every Space. */
  readonly filteredKeys: ReadonlySet<string>;
  readonly keyOf: (row: T) => string;
  /** Each Space's membership, in Space order. */
  readonly memberships: ReadonlyArray<(row: SpaceRow) => boolean>;
}): { readonly rows: readonly T[]; readonly elsewhereKeys: ReadonlySet<string> } {
  const elsewhere = input.everySpace.filter((row) => {
    const key = input.keyOf(row);
    return !input.shownKeys.has(key) && !input.filteredKeys.has(key);
  });
  if (elsewhere.length === 0) return { rows: input.listed, elsewhereKeys: new Set() };
  const rank = (row: T) => {
    const index = input.memberships.findIndex((includes) => includes(row));
    return index < 0 ? input.memberships.length : index;
  };
  const ranked = elsewhere.map((row, at) => ({ row, at, rank: rank(row) }));
  ranked.sort((a, b) => a.rank - b.rank || a.at - b.at);
  const rows = ranked.map((entry) => entry.row);
  return { rows: [...input.listed, ...rows], elsewhereKeys: new Set(rows.map(input.keyOf)) };
}

/** A rule's compiled pattern. An invalid pattern is inert and reports why; an empty one is inert. */
export function compileHiddenRule(rule: Pick<HiddenRule, "pattern" | "caseSensitive">): {
  readonly regex: RegExp | null;
  readonly error: string | null;
} {
  if (rule.pattern === "") return { regex: null, error: null };
  try {
    return { regex: new RegExp(rule.pattern, rule.caseSensitive ? "" : "i"), error: null };
  } catch (error) {
    return { regex: null, error: error instanceof Error ? error.message : String(error) };
  }
}

export interface HiddenFilterSubject {
  /** Scoped thread key. */
  readonly key: string;
  /** `${environmentId}:${projectId}`. */
  readonly projectKey: string;
  /**
   * The names the sidebar shows the project under: its folder's name and, for a subfolder of a
   * repository folder, the project's own title, which its thread rows show.
   */
  readonly projectNames: ReadonlyArray<string>;
  readonly title: string;
}

export interface HiddenClassification {
  readonly hiddenProject: boolean;
  readonly hiddenThread: boolean;
  /** A rule files it as an automation. */
  readonly automation: boolean;
}

/** Compile the hidden rules and explicit hides once, for every row and project folder. */
export function compileHiddenFilters(
  state: Pick<SidebarSpacesState, "hiddenRules" | "hiddenProjectKeys" | "hiddenThreadKeys">,
) {
  const rules = state.hiddenRules.flatMap((rule) => {
    if (!rule.enabled) return [];
    const { regex } = compileHiddenRule(rule);
    return regex === null ? [] : [{ ...rule, regex }];
  });
  const projectKeys = new Set(state.hiddenProjectKeys);
  const threadKeys = new Set(state.hiddenThreadKeys);
  const matches = (target: HiddenRuleTarget, action: HiddenRuleAction, text: string | null) =>
    text !== null &&
    rules.some((rule) => rule.target === target && rule.action === action && rule.regex.test(text));
  return {
    /** A project folder: hidden by any member's key or by its display name. */
    projectHidden: (project: { readonly keys: ReadonlyArray<string>; readonly name: string }) =>
      project.keys.some((key) => projectKeys.has(key)) || matches("project", "hide", project.name),
    classify: (subject: HiddenFilterSubject): HiddenClassification => ({
      hiddenProject:
        projectKeys.has(subject.projectKey) ||
        subject.projectNames.some((name) => matches("project", "hide", name)),
      hiddenThread: threadKeys.has(subject.key) || matches("thread", "hide", subject.title),
      automation:
        matches("thread", "automation", subject.title) ||
        subject.projectNames.some((name) => matches("project", "automation", name)),
    }),
  };
}

/** Escape text for a rule that matches it literally. */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

/**
 * Custom (tkstang/space-window): a Space window's one Space, as the selection and project filter
 * keys its sidebar reads in place of the stored ones, so the Space always reads as held. Computed
 * on each render, so the keys follow the Space's members. Null once the Space is deleted.
 */
export function resolveFixedSpaceScope(
  spaceId: string,
  spaces: ReadonlyArray<SidebarSpace>,
  pickableKeys: ReadonlyArray<string>,
): {
  readonly space: SidebarSpace;
  readonly selection: SidebarSpaceSelection;
  readonly scopeKeys: ReadonlyArray<string>;
} | null {
  const space = spaces.find((candidate) => candidate.id === spaceId);
  if (space === undefined) return null;
  const scopeKeys = spaceSelectionKeys(space, spaces, pickableKeys);
  return { space, selection: { spaceId: space.id, appliedKeys: scopeKeys }, scopeKeys };
}
