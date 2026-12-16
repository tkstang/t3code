import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";

import {
  leaf,
  leavesOf,
  mapLeaves,
  normalize,
  pathOf,
  type PaneChild,
  type PaneNode,
  type Placement,
  placeRefs,
} from "./splitTree";

/**
 * Saved split layouts. A split is a grid of thread panes. A thread belongs to at most one split, so
 * the route alone decides what is on screen: a routed thread that belongs to a split shows that
 * split with its pane focused, any other thread shows alone.
 */

/** Most panes one split shows at once. Each is a live chat. */
export const MAX_SPLIT_PANES = 6;

export interface SavedSplit {
  readonly id: string;
  /** Always a branch: a split left with one pane dissolves. */
  readonly root: PaneNode;
}

export interface SplitPanesState {
  readonly splits: ReadonlyArray<SavedSplit>;
}

export const EMPTY_SPLIT_PANES_STATE: SplitPanesState = { splits: [] };

/** A split's threads, left to right and top to bottom. */
export function panesOf(split: SavedSplit): ReadonlyArray<ScopedThreadRef> {
  return leavesOf(split.root).map((node) => node.ref);
}

export function findSplitForThread(
  state: SplitPanesState,
  ref: ScopedThreadRef,
): SavedSplit | null {
  const key = scopedThreadKey(ref);
  return (
    state.splits.find((split) => panesOf(split).some((pane) => scopedThreadKey(pane) === key)) ??
    null
  );
}

/** Takes the threads in `keys` out of every split. A split left with one pane dissolves. */
function withoutThreads(state: SplitPanesState, keys: ReadonlySet<string>): SplitPanesState {
  let changed = false;
  const splits = state.splits.flatMap((split) => {
    if (!panesOf(split).some((pane) => keys.has(scopedThreadKey(pane)))) return [split];
    changed = true;
    const root = mapLeaves(split.root, (node) =>
      keys.has(scopedThreadKey(node.ref)) ? null : node,
    );
    return root?.kind === "branch" ? [{ ...split, root }] : [];
  });
  return changed ? { splits } : state;
}

export function removeThreadFromSplits(
  state: SplitPanesState,
  ref: ScopedThreadRef,
): SplitPanesState {
  return withoutThreads(state, new Set([scopedThreadKey(ref)]));
}

/** The dropped threads that can have a pane in `root`: those open in it, and new ones to the cap. */
export function refsWithRoom(
  root: PaneNode,
  dropped: ReadonlyArray<ScopedThreadRef>,
): ReadonlyArray<ScopedThreadRef> {
  const open = new Set(leavesOf(root).map((node) => scopedThreadKey(node.ref)));
  let room = MAX_SPLIT_PANES - open.size;
  const seen = new Set<string>();
  return dropped.filter((ref) => {
    const key = scopedThreadKey(ref);
    if (seen.has(key)) return false;
    seen.add(key);
    if (open.has(key)) return true;
    room -= 1;
    return room >= 0;
  });
}

export interface PlaceResult {
  readonly state: SplitPanesState;
  /** How many of the dropped threads have a pane where they were dropped. */
  readonly placed: number;
}

/**
 * Opens `dropped` at `placement` in the split `anchor` belongs to, or in a new split around it. A
 * thread already in that split moves; one in another split leaves it. Threads past the pane cap
 * are left out.
 */
export function placeThreads(
  state: SplitPanesState,
  anchor: ScopedThreadRef,
  dropped: ReadonlyArray<ScopedThreadRef>,
  placement: Placement,
  newSplitId: () => string,
): PlaceResult {
  const current = findSplitForThread(state, anchor);
  const root = current?.root ?? leaf(anchor);
  const refs = refsWithRoom(root, dropped);
  const next = placeRefs(root, placement, refs);
  if (next?.kind !== "branch") return { state, placed: 0 };
  const arriving = new Set(refs.filter((ref) => pathOf(root, ref) === null).map(scopedThreadKey));
  const others = withoutThreads(state, arriving);
  return {
    state: {
      splits:
        current === null
          ? [...others.splits, { id: newSplitId(), root: next }]
          : others.splits.map((split) =>
              split.id === current.id ? { ...split, root: next } : split,
            ),
    },
    placed: refs.length,
  };
}

/** Shows `dropped` in the pane that shows `target`, which leaves the split, or swaps the two. */
export function replacePane(
  state: SplitPanesState,
  target: ScopedThreadRef,
  dropped: ScopedThreadRef,
): SplitPanesState {
  const targetKey = scopedThreadKey(target);
  const droppedKey = scopedThreadKey(dropped);
  const split = findSplitForThread(state, target);
  if (split === null || targetKey === droppedKey) return state;
  const swaps = panesOf(split).some((pane) => scopedThreadKey(pane) === droppedKey);
  const root = mapLeaves(split.root, (node) => {
    const key = scopedThreadKey(node.ref);
    return key === targetKey ? leaf(dropped) : key === droppedKey ? leaf(target) : node;
  });
  if (root === null) return state;
  const others = swaps ? state : withoutThreads(state, new Set([droppedKey]));
  return {
    splits: others.splits.map((entry) => (entry.id === split.id ? { ...entry, root } : entry)),
  };
}

/** Saves a resized layout, unless the split has changed since `from`, the layout it resized. */
export function setSplitRoot(
  state: SplitPanesState,
  splitId: string,
  from: PaneNode,
  root: PaneNode,
): SplitPanesState {
  return {
    splits: state.splits.map((split) =>
      split.id === splitId && split.root === from ? { ...split, root } : split,
    ),
  };
}

export function dissolveSplit(state: SplitPanesState, splitId: string): SplitPanesState {
  const splits = state.splits.filter((split) => split.id !== splitId);
  return splits.length === state.splits.length ? state : { splits };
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
  return panesOf(split).some((pane) => !leaving.has(scopedThreadKey(pane)));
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
  const keyed = state.splits.flatMap(panesOf).map(scopedThreadKey);
  if (!keyed.some((key) => verdicts.has(key))) return state;
  const placed = new Set(keyed.filter((key) => !verdicts.has(key)));
  const splits = state.splits.flatMap((split) => {
    if (!panesOf(split).some((pane) => verdicts.has(scopedThreadKey(pane)))) return [split];
    const root = mapLeaves(split.root, (node) => {
      const verdict = verdicts.get(scopedThreadKey(node.ref));
      if (verdict === undefined) return node;
      if (verdict.kind === "remove" || placed.has(scopedThreadKey(verdict.to))) return null;
      placed.add(scopedThreadKey(verdict.to));
      return leaf(verdict.to);
    });
    return root?.kind === "branch" ? [{ ...split, root }] : [];
  });
  return { splits };
}

/**
 * Which pane takes the route when the routed pane at `ref` departs: the thread it moved to, else
 * the next pane in reading order, else the one before it, else none (the split dissolves, and
 * upstream's own handling of a missing thread applies).
 */
export function routeSurvivor(
  split: SavedSplit,
  ref: ScopedThreadRef,
  verdicts: ReadonlyMap<string, PaneLifecycleVerdict>,
): ScopedThreadRef | null {
  const own = verdicts.get(scopedThreadKey(ref));
  if (own?.kind === "replace") return own.to;
  const panes = panesOf(split);
  const index = panes.findIndex((pane) => scopedThreadKey(pane) === scopedThreadKey(ref));
  if (index === -1) return null;
  const stays = (pane: ScopedThreadRef) => verdicts.get(scopedThreadKey(pane))?.kind !== "remove";
  const survivor =
    panes.slice(index + 1).find(stays) ?? panes.slice(0, index).toReversed().find(stays) ?? null;
  if (survivor === null) return null;
  const verdict = verdicts.get(scopedThreadKey(survivor));
  return verdict?.kind === "replace" ? verdict.to : survivor;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/**
 * Reads a persisted value: malformed entries, repeated threads and panes past the cap are dropped.
 * A split saved before grids (`panes` in a row, with `ratios`) becomes a tree of one row.
 */
export function sanitizeSplitPanesState(raw: unknown): SplitPanesState {
  if (!isRecord(raw) || !Array.isArray(raw.splits)) return EMPTY_SPLIT_PANES_STATE;
  const taken = new Set<string>();
  const readSplit = (entry: unknown): SavedSplit[] => {
    if (!isRecord(entry) || typeof entry.id !== "string") return [];
    const own = new Set<string>();
    const readLeaf = (value: unknown): PaneNode | null => {
      if (!isRecord(value)) return null;
      const { environmentId, threadId } = value;
      if (typeof environmentId !== "string" || typeof threadId !== "string") return null;
      const ref = scopeThreadRef(environmentId as EnvironmentId, threadId as ThreadId);
      const key = scopedThreadKey(ref);
      if (taken.has(key) || own.has(key) || own.size >= MAX_SPLIT_PANES) return null;
      own.add(key);
      return leaf(ref);
    };
    const readNode = (value: unknown): PaneNode | null => {
      if (!isRecord(value)) return null;
      if (value.kind === "leaf") return readLeaf(value.ref);
      const { axis, children } = value;
      if ((axis !== "row" && axis !== "column") || !Array.isArray(children)) return null;
      const kept = children.flatMap((child: unknown): PaneChild[] => {
        const node = isRecord(child) ? readNode(child.node) : null;
        if (node === null || !isRecord(child)) return [];
        const { weight } = child;
        const valid = typeof weight === "number" && Number.isFinite(weight) && weight > 0;
        return [{ weight: valid ? weight : 1 / children.length, node }];
      });
      if (kept.length === 0) return null;
      // Scaled to their largest, so no set of finite weights overflows or vanishes when summed.
      const largest = Math.max(...kept.map((child) => child.weight));
      const weigh = (weight: number) => Math.max(weight / largest, 1e-3);
      return {
        kind: "branch",
        axis,
        children: kept.map((child) => ({ ...child, weight: weigh(child.weight) })),
      };
    };
    const { panes, ratios } = entry;
    const root = Array.isArray(panes)
      ? readNode({
          axis: "row",
          children: panes.map((ref: unknown, i) => ({
            weight: Array.isArray(ratios) && ratios.length === panes.length ? ratios[i] : undefined,
            node: { kind: "leaf", ref },
          })),
        })
      : readNode(entry.root);
    const canonical = root === null ? null : normalize(root);
    if (canonical?.kind !== "branch") return [];
    for (const key of own) taken.add(key);
    return [{ id: entry.id, root: canonical }];
  };
  return { splits: raw.splits.flatMap(readSplit) };
}
