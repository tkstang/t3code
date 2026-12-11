import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  EMPTY_SPLIT_PANES_STATE,
  findSplitForThread,
  MAX_SPLIT_PANES,
  type PaneLifecycleVerdict,
  panesOf,
  placeThreads,
  reconcileSplits,
  removeThreadFromSplits,
  replacePane,
  routeSurvivor,
  sanitizeSplitPanesState,
  setSplitRoot,
  splitKeepsRoute,
  type SplitPanesState,
} from "./splitPanes.logic";
import { leaf, type PaneNode, type Placement } from "./splitTree";

const ref = (id: string) => scopeThreadRef("env-1" as EnvironmentId, ThreadId.make(id));
const [a, b, c, d, e] = ["a", "b", "c", "d", "e"].map(ref) as [
  ReturnType<typeof ref>,
  ReturnType<typeof ref>,
  ReturnType<typeof ref>,
  ReturnType<typeof ref>,
  ReturnType<typeof ref>,
];
const keyOf = (pane: ReturnType<typeof ref>) => scopedThreadKey(pane);
let nextId = 0;
const newId = () => `split-${++nextId}`;
const row = (refs: ReadonlyArray<typeof a>, weights?: ReadonlyArray<number>): PaneNode => ({
  kind: "branch",
  axis: "row",
  children: refs.map((pane, i) => ({ weight: weights?.[i] ?? 1 / refs.length, node: leaf(pane) })),
});
const HALF_RIGHT: Placement = { mode: "half", path: [], side: "right" };

describe("split panes", () => {
  it("starts a split from a lone thread, found from either pane", () => {
    const { state, placed } = placeThreads(EMPTY_SPLIT_PANES_STATE, a, [b], HALF_RIGHT, newId);
    expect(placed).toBe(1);
    expect(panesOf(findSplitForThread(state, a)!)).toEqual([a, b]);
    expect(findSplitForThread(state, b)).toBe(findSplitForThread(state, a));
    expect(findSplitForThread(state, c)).toBeNull();
  });

  it("takes a thread out of its old split, dissolving one left with a single pane", () => {
    const first = placeThreads(EMPTY_SPLIT_PANES_STATE, a, [b], HALF_RIGHT, newId).state;
    const { state } = placeThreads(first, c, [b], HALF_RIGHT, newId);
    expect(state.splits.map(panesOf)).toEqual([[c, b]]);
  });

  it("opens as many dropped threads as the cap allows, and still moves one already open", () => {
    const many = Array.from({ length: MAX_SPLIT_PANES + 2 }, (_, i) => ref(`t${i}`));
    const full = placeThreads(EMPTY_SPLIT_PANES_STATE, a, many, HALF_RIGHT, newId);
    expect(full.placed).toBe(MAX_SPLIT_PANES - 1);
    const at = { mode: "half", path: [0], side: "left" } as const;
    expect(placeThreads(full.state, a, [e], at, newId).placed).toBe(0);
    const moved = placeThreads(full.state, a, [many[2]!], at, newId);
    expect(moved.placed).toBe(1);
    expect(panesOf(moved.state.splits[0]!).slice(0, 2)).toEqual([many[2], a]);
    expect(panesOf(moved.state.splits[0]!)).toHaveLength(MAX_SPLIT_PANES);
  });

  it("shows a thread in a pane, or swaps two panes of the same split", () => {
    const state: SplitPanesState = { splits: [{ id: "s", root: row([a, b]) }] };
    expect(panesOf(replacePane(state, b, c).splits[0]!)).toEqual([a, c]);
    expect(panesOf(replacePane(state, b, a).splits[0]!)).toEqual([b, a]);
  });

  it("removing a pane from a two-pane split returns both threads to full view", () => {
    const state: SplitPanesState = { splits: [{ id: "s", root: row([a, b]) }] };
    expect(removeThreadFromSplits(state, b).splits).toEqual([]);
  });
});

describe("saved splits", () => {
  it("turns a split saved before grids into one row with its widths", () => {
    const state = sanitizeSplitPanesState({
      splits: [
        { id: "x", panes: [a, b], ratios: [0.75, 0.25] },
        { id: "y", panes: [b, c] },
        { id: "z", panes: "nope" },
      ],
    });
    // B is already in the first split, which leaves the second with one pane.
    expect(state.splits).toEqual([{ id: "x", root: row([a, b], [0.75, 0.25]) }]);
  });

  it("keeps a valid split whose thread a discarded entry also names, and any finite weights", () => {
    const state = sanitizeSplitPanesState({
      splits: [
        { id: "lone", panes: [a] },
        { id: "kept", panes: [a, b], ratios: [Number.MAX_VALUE, Number.MAX_VALUE] },
      ],
    });
    expect(state.splits).toEqual([{ id: "kept", root: row([a, b]) }]);
  });

  it("saves a resize only onto the layout it resized", () => {
    const from = row([a, b, c]);
    const resized = row([a, b, c], [0.5, 0.25, 0.25]);
    const state: SplitPanesState = { splits: [{ id: "s", root: from }] };
    expect(setSplitRoot(state, "s", from, resized).splits[0]!.root).toBe(resized);
    const later = removeThreadFromSplits(state, c);
    expect(panesOf(setSplitRoot(later, "s", from, resized).splits[0]!)).toEqual([a, b]);
  });

  it("reads back a grid as saved, and drops what is malformed inside one", () => {
    const grid: PaneNode = {
      kind: "branch",
      axis: "row",
      children: [
        { weight: 0.5, node: leaf(a) },
        {
          weight: 0.5,
          node: {
            kind: "branch",
            axis: "column",
            children: [
              { weight: 0.5, node: leaf(b) },
              { weight: 0.5, node: leaf(c) },
            ],
          },
        },
      ],
    };
    const saved: unknown = JSON.parse(JSON.stringify({ splits: [{ id: "g", root: grid }] }));
    expect(sanitizeSplitPanesState(saved)).toEqual({ splits: [{ id: "g", root: grid }] });
    const broken = { ...grid, children: [...grid.children, { weight: -1, node: { kind: "?" } }] };
    expect(sanitizeSplitPanesState({ splits: [{ id: "g", root: broken }] })).toEqual({
      splits: [{ id: "g", root: grid }],
    });
  });
});

describe("route ownership on removal", () => {
  const state: SplitPanesState = { splits: [{ id: "s", root: row([a, b, c]) }] };

  it("is the split's while another pane stays", () => {
    expect(splitKeepsRoute(state, a)).toBe(true);
    expect(splitKeepsRoute(state, a, [b])).toBe(true);
  });

  it("is not the split's when every pane leaves or the thread is in no split", () => {
    expect(splitKeepsRoute(state, a, [b, c])).toBe(false);
    expect(splitKeepsRoute(state, d)).toBe(false);
  });
});

describe("lifecycle reconciliation", () => {
  const split = { id: "s", root: row([a, b, c], [0.5, 0.25, 0.25]) };
  const remove: PaneLifecycleVerdict = { kind: "remove" };

  it("swaps a moved thread in place and keeps the layout", () => {
    const moved = scopeThreadRef("env-2" as EnvironmentId, ThreadId.make("b2"));
    const next = reconcileSplits(
      { splits: [split] },
      new Map([[keyOf(b), { kind: "replace", to: moved } as const]]),
    );
    expect(next.splits[0]!.root).toEqual(row([a, moved, c], [0.5, 0.25, 0.25]));
  });

  it("drops removed threads and dissolves a split left with one pane", () => {
    const next = reconcileSplits(
      { splits: [split] },
      new Map([
        [keyOf(a), { kind: "remove" } as const],
        [keyOf(c), { kind: "remove" } as const],
      ]),
    );
    expect(next.splits).toEqual([]);
  });

  it("closes a moved pane whose destination already sits in a split", () => {
    const next = reconcileSplits(
      { splits: [split, { id: "t", root: row([d, e]) }] },
      new Map([[keyOf(a), { kind: "replace", to: d } as const]]),
    );
    expect(next.splits.map(panesOf)).toEqual([
      [b, c],
      [d, e],
    ]);
  });

  it("routes a departed pane to its destination, else the next, else the one before", () => {
    expect(routeSurvivor(split, a, new Map([[keyOf(a), remove]]))).toEqual(b);
    expect(routeSurvivor(split, c, new Map([[keyOf(c), remove]]))).toEqual(b);
    expect(
      routeSurvivor(
        split,
        a,
        new Map([
          [keyOf(a), remove],
          [keyOf(b), remove],
        ]),
      ),
    ).toEqual(c);
    expect(routeSurvivor(split, b, new Map([[keyOf(b), { kind: "replace", to: d }]]))).toEqual(d);
  });
});
