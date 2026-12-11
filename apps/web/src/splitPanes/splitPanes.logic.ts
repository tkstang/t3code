import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";

/**
 * Saved split layouts. A split is an ordered row of thread panes. A thread belongs to at most
 * one split, so the route alone decides what is on screen: a routed thread that belongs to a split
 * shows that split with its pane focused, any other thread shows alone.
 */

/** Most panes one split shows side by side. */
export const MAX_SPLIT_PANES = 4;
/** Smallest share of the row a pane can be dragged to. */
const MIN_PANE_FRACTION = 0.15;

export interface SavedSplit {
  readonly id: string;
  readonly panes: ReadonlyArray<ScopedThreadRef>;
  /** One weight per pane, summing to 1. A length mismatch means equal panes. */
  readonly ratios: ReadonlyArray<number>;
}

export interface SplitPanesState {
  readonly splits: ReadonlyArray<SavedSplit>;
}

export const EMPTY_SPLIT_PANES_STATE: SplitPanesState = { splits: [] };

function sameThread(a: ScopedThreadRef, b: ScopedThreadRef): boolean {
  return scopedThreadKey(a) === scopedThreadKey(b);
}

export function equalRatios(count: number): ReadonlyArray<number> {
  return count <= 0 ? [] : Array.from({ length: count }, () => 1 / count);
}

/** Ratios for `count` panes: the saved ones, clamped and renormalized, or equal shares. */
export function normalizeRatios(
  ratios: ReadonlyArray<number>,
  count: number,
): ReadonlyArray<number> {
  if (count <= 0) return [];
  if (ratios.length !== count) return equalRatios(count);
  const min = Math.min(MIN_PANE_FRACTION, 1 / count);
  const clamped = ratios.map((value) =>
    Number.isFinite(value) && value > 0 ? Math.max(min, value) : 1 / count,
  );
  const sum = clamped.reduce((total, value) => total + value, 0);
  return clamped.map((value) => value / sum);
}

/** Narrowest a pane may be drawn, in CSS pixels. */
export const MIN_PANE_WIDTH_PX = 320;

/**
 * The smallest share of a `widthPx` row one of `count` panes can be resized to and still be drawn
 * at that share: the larger of the fraction floor and the pixel floor. `null` when the panes do not
 * fit at their minimum width at all (the row scrolls), so no ratio the user drags would show.
 */
export function feasibleMinFraction(
  widthPx: number,
  count: number,
  minWidthPx: number = MIN_PANE_WIDTH_PX,
): number | null {
  if (count <= 0 || !Number.isFinite(widthPx) || widthPx <= 0) return null;
  if (count * minWidthPx > widthPx) return null;
  return Math.min(1 / count, Math.max(MIN_PANE_FRACTION, minWidthPx / widthPx));
}

/**
 * `ratios` renormalized to sum to 1 with every pane at least `minFraction` (capped at an equal
 * share). Panes below the floor rise to it; the others give up the difference in proportion to
 * how far each sits above the floor, so their order of size is kept.
 */
export function enforceMinFraction(
  ratios: ReadonlyArray<number>,
  minFraction: number,
): ReadonlyArray<number> {
  const count = ratios.length;
  if (count === 0) return ratios;
  const min = Math.max(0, Math.min(minFraction, 1 / count));
  const valid = ratios.map((value) => (Number.isFinite(value) && value > 0 ? value : 0));
  const sum = valid.reduce((total, value) => total + value, 0);
  if (sum <= 0) return equalRatios(count);
  const shares = valid.map((value) => value / sum);
  const raised = shares.filter((value) => value < min).length;
  if (raised === 0) return shares;
  // What the panes above the floor share beyond it, before and after the low ones rise.
  const surplus = shares.reduce((total, value) => total + (value >= min ? value - min : 0), 0);
  const available = 1 - min * count;
  const scale = surplus > 0 ? available / surplus : 0;
  const keep = count - raised;
  return shares.map((value) =>
    value < min ? min : surplus > 0 ? min + (value - min) * scale : min + available / keep,
  );
}

/**
 * Moves the divider after pane `index` by `delta` (a fraction of the row width). No pane, in the
 * pair or elsewhere, ends below `minFraction` (default: the fraction floor), so a pixel floor
 * passed in from `feasibleMinFraction` keeps every ratio one the row can actually draw, even when
 * the saved ratios came from a wider row.
 */
export function resizeRatios(
  ratios: ReadonlyArray<number>,
  index: number,
  delta: number,
  minFraction: number = MIN_PANE_FRACTION,
): ReadonlyArray<number> {
  const count = ratios.length;
  if (index < 0 || index >= count - 1 || !Number.isFinite(delta)) return ratios;
  const floored = enforceMinFraction(ratios, minFraction);
  const left = floored[index]!;
  const right = floored[index + 1]!;
  const pair = left + right;
  const min = Math.min(minFraction, pair / 2);
  const nextLeft = Math.min(pair - min, Math.max(min, left + delta));
  return floored.map((value, i) =>
    i === index ? nextLeft : i === index + 1 ? pair - nextLeft : value,
  );
}

export function findSplitForThread(
  state: SplitPanesState,
  ref: ScopedThreadRef,
): SavedSplit | null {
  return state.splits.find((split) => split.panes.some((pane) => sameThread(pane, ref))) ?? null;
}

/**
 * Whether the split takes the route when `ref`, the routed thread, leaves along with `alsoLeaving`:
 * true when `ref` sits in a split with a pane that stays. That split forwards the route to the pane
 * (see `routeSurvivor`), so nothing else should move the route when the thread goes.
 */
export function splitKeepsRoute(
  state: SplitPanesState,
  ref: ScopedThreadRef,
  alsoLeaving: Iterable<ScopedThreadRef> = [],
): boolean {
  const split = findSplitForThread(state, ref);
  if (split === null) return false;
  const leaving = new Set([scopedThreadKey(ref), ...[...alsoLeaving].map(scopedThreadKey)]);
  return split.panes.some((pane) => !leaving.has(scopedThreadKey(pane)));
}

/** Removes `ref` from whichever split holds it. A split left with one pane dissolves. */
export function removeThreadFromSplits(
  state: SplitPanesState,
  ref: ScopedThreadRef,
): SplitPanesState {
  let changed = false;
  const splits: SavedSplit[] = [];
  for (const split of state.splits) {
    const index = split.panes.findIndex((pane) => sameThread(pane, ref));
    if (index === -1) {
      splits.push(split);
      continue;
    }
    changed = true;
    const panes = split.panes.filter((_, i) => i !== index);
    if (panes.length < 2) continue;
    splits.push({ ...split, panes, ratios: equalRatios(panes.length) });
  }
  return changed ? { splits } : state;
}

export type AddPaneResult =
  | { readonly kind: "added"; readonly state: SplitPanesState }
  | { readonly kind: "unchanged" }
  | { readonly kind: "full" };

/**
 * Puts `dropped` next to `anchor`: into the anchor's split, or into a new split of the two.
 * `position` is the pane index to insert at (default: the end). A thread that was in another
 * split leaves it, since a thread belongs to one split.
 */
export function addPaneBeside(
  state: SplitPanesState,
  anchor: ScopedThreadRef,
  dropped: ScopedThreadRef,
  newSplitId: () => string,
  position?: number,
): AddPaneResult {
  if (sameThread(anchor, dropped)) return { kind: "unchanged" };
  const anchorSplit = findSplitForThread(state, anchor);
  if (anchorSplit?.panes.some((pane) => sameThread(pane, dropped))) return { kind: "unchanged" };
  if (anchorSplit && anchorSplit.panes.length >= MAX_SPLIT_PANES) return { kind: "full" };
  const without = removeThreadFromSplits(state, dropped);
  // Removing the dropped thread can dissolve or reshape another split, never the anchor's.
  const current = findSplitForThread(without, anchor);
  if (current === null) {
    const panes = position === 0 ? [dropped, anchor] : [anchor, dropped];
    return {
      kind: "added",
      state: {
        splits: [...without.splits, { id: newSplitId(), panes, ratios: equalRatios(2) }],
      },
    };
  }
  const at = Math.max(0, Math.min(position ?? current.panes.length, current.panes.length));
  const panes = [...current.panes.slice(0, at), dropped, ...current.panes.slice(at)];
  return {
    kind: "added",
    state: {
      splits: without.splits.map((split) =>
        split.id === current.id ? { ...split, panes, ratios: equalRatios(panes.length) } : split,
      ),
    },
  };
}

/** Shows `dropped` in the pane that shows `target`; `target` leaves the split. */
export function replacePane(
  state: SplitPanesState,
  target: ScopedThreadRef,
  dropped: ScopedThreadRef,
): SplitPanesState {
  if (sameThread(target, dropped)) return state;
  const split = findSplitForThread(state, target);
  if (split === null) return state;
  if (split.panes.some((pane) => sameThread(pane, dropped))) {
    // Already in this split: swap the two panes.
    const panes = split.panes.map((pane) =>
      sameThread(pane, target) ? dropped : sameThread(pane, dropped) ? target : pane,
    );
    return {
      splits: state.splits.map((entry) => (entry.id === split.id ? { ...entry, panes } : entry)),
    };
  }
  const without = removeThreadFromSplits(
    { splits: state.splits.filter((entry) => entry.id !== split.id) },
    dropped,
  );
  const panes = split.panes.map((pane) => (sameThread(pane, target) ? dropped : pane));
  return { splits: [...without.splits, { ...split, panes }] };
}

export function setSplitRatios(
  state: SplitPanesState,
  splitId: string,
  ratios: ReadonlyArray<number>,
): SplitPanesState {
  return {
    splits: state.splits.map((split) =>
      split.id === splitId
        ? { ...split, ratios: normalizeRatios(ratios, split.panes.length) }
        : split,
    ),
  };
}

/** What authoritative lifecycle state says about one saved pane. */
export type PaneLifecycleVerdict =
  /** Archived or deleted: the pane leaves its split. */
  | { readonly kind: "remove" }
  /** Moved to another host: the pane shows the thread where it continues, in the same slot. */
  | { readonly kind: "replace"; readonly to: ScopedThreadRef };

/**
 * Applies every verdict in one pass, so a moved thread's pane is swapped in place (never removed
 * and re-added, which could dissolve a two-pane split in between) and several departures at once
 * settle in one store write. A split left with fewer than two panes dissolves; a destination that
 * already sits in a split stays where it is and its old pane closes.
 */
export function reconcileSplits(
  state: SplitPanesState,
  verdicts: ReadonlyMap<string, PaneLifecycleVerdict>,
): SplitPanesState {
  if (verdicts.size === 0) return state;
  const placed = new Set<string>();
  for (const split of state.splits) {
    for (const pane of split.panes) {
      if (!verdicts.has(scopedThreadKey(pane))) placed.add(scopedThreadKey(pane));
    }
  }
  let changed = false;
  const splits: SavedSplit[] = [];
  for (const split of state.splits) {
    const panes: ScopedThreadRef[] = [];
    let splitChanged = false;
    for (const pane of split.panes) {
      const verdict = verdicts.get(scopedThreadKey(pane));
      if (verdict === undefined) {
        panes.push(pane);
        continue;
      }
      splitChanged = true;
      if (verdict.kind === "replace" && !placed.has(scopedThreadKey(verdict.to))) {
        placed.add(scopedThreadKey(verdict.to));
        panes.push(verdict.to);
      }
    }
    if (!splitChanged) {
      splits.push(split);
      continue;
    }
    changed = true;
    if (panes.length < 2) continue;
    const ratios = panes.length === split.panes.length ? split.ratios : equalRatios(panes.length);
    splits.push({ ...split, panes, ratios });
  }
  return changed ? { splits } : state;
}

/**
 * Which pane takes the route when the routed pane at `ref` departs: the thread it moved to, else
 * the pane to its right, else the one to its left, else none (the split dissolves, and upstream's
 * own handling of a missing thread applies).
 */
export function routeSurvivor(
  split: SavedSplit,
  ref: ScopedThreadRef,
  verdicts: ReadonlyMap<string, PaneLifecycleVerdict>,
): ScopedThreadRef | null {
  const own = verdicts.get(scopedThreadKey(ref));
  if (own?.kind === "replace") return own.to;
  const index = split.panes.findIndex((pane) => sameThread(pane, ref));
  if (index === -1) return null;
  const stays = (pane: ScopedThreadRef) => verdicts.get(scopedThreadKey(pane))?.kind !== "remove";
  const right = split.panes.slice(index + 1).find(stays);
  const left = split.panes.slice(0, index).toReversed().find(stays);
  const survivor = right ?? left ?? null;
  if (survivor === null) return null;
  const verdict = verdicts.get(scopedThreadKey(survivor));
  return verdict?.kind === "replace" ? verdict.to : survivor;
}

export function dissolveSplit(state: SplitPanesState, splitId: string): SplitPanesState {
  const splits = state.splits.filter((split) => split.id !== splitId);
  return splits.length === state.splits.length ? state : { splits };
}

/** Drops malformed entries and repeated threads from a persisted value. */
export function sanitizeSplitPanesState(raw: unknown): SplitPanesState {
  const splits = (raw as { splits?: unknown } | null)?.splits;
  if (!Array.isArray(splits)) return EMPTY_SPLIT_PANES_STATE;
  const seen = new Set<string>();
  const result: SavedSplit[] = [];
  for (const entry of splits) {
    const split = entry as Partial<SavedSplit> | null;
    if (typeof split?.id !== "string" || !Array.isArray(split.panes)) continue;
    const panes: ScopedThreadRef[] = [];
    for (const pane of split.panes) {
      const ref = pane as Partial<ScopedThreadRef> | null;
      if (typeof ref?.environmentId !== "string" || typeof ref.threadId !== "string") continue;
      const scoped = scopeThreadRef(ref.environmentId as EnvironmentId, ref.threadId as ThreadId);
      const key = scopedThreadKey(scoped);
      if (seen.has(key) || panes.length >= MAX_SPLIT_PANES) continue;
      seen.add(key);
      panes.push(scoped);
    }
    if (panes.length < 2) continue;
    const ratios = Array.isArray(split.ratios) ? (split.ratios as number[]) : [];
    result.push({ id: split.id, panes, ratios: normalizeRatios(ratios, panes.length) });
  }
  return { splits: result };
}
