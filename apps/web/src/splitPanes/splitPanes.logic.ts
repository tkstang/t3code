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

/** Moves the divider after pane `index` by `delta` (a fraction of the row width). */
export function resizeRatios(
  ratios: ReadonlyArray<number>,
  index: number,
  delta: number,
): ReadonlyArray<number> {
  const count = ratios.length;
  if (index < 0 || index >= count - 1 || !Number.isFinite(delta)) return ratios;
  const left = ratios[index]!;
  const right = ratios[index + 1]!;
  const pair = left + right;
  const min = Math.min(MIN_PANE_FRACTION, pair / 2);
  const nextLeft = Math.min(pair - min, Math.max(min, left + delta));
  return ratios.map((value, i) =>
    i === index ? nextLeft : i === index + 1 ? pair - nextLeft : value,
  );
}

export function findSplitForThread(
  state: SplitPanesState,
  ref: ScopedThreadRef,
): SavedSplit | null {
  return state.splits.find((split) => split.panes.some((pane) => sameThread(pane, ref))) ?? null;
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
