import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  addPaneBeside,
  EMPTY_SPLIT_PANES_STATE,
  feasibleMinFraction,
  findSplitForThread,
  MAX_SPLIT_PANES,
  normalizeRatios,
  type PaneLifecycleVerdict,
  reconcileSplits,
  removeThreadFromSplits,
  replacePane,
  resizeRatios,
  routeSurvivor,
  sanitizeSplitPanesState,
  type SplitPanesState,
} from "./splitPanes.logic";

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

function added(result: ReturnType<typeof addPaneBeside>): SplitPanesState {
  if (result.kind !== "added") throw new Error(`expected added, got ${result.kind}`);
  return result.state;
}

describe("split panes", () => {
  it("starts a split from a lone thread and the route resolves to it from either pane", () => {
    const state = added(addPaneBeside(EMPTY_SPLIT_PANES_STATE, a, b, newId));
    expect(findSplitForThread(state, a)?.panes).toEqual([a, b]);
    expect(findSplitForThread(state, b)).toBe(findSplitForThread(state, a));
    expect(findSplitForThread(state, c)).toBeNull();
  });

  it("moves a thread out of its old split, dissolving a split left with one pane", () => {
    const first = added(addPaneBeside(EMPTY_SPLIT_PANES_STATE, a, b, newId));
    const second = added(addPaneBeside(first, c, b, newId));
    expect(findSplitForThread(second, a)).toBeNull();
    expect(findSplitForThread(second, c)?.panes).toEqual([c, b]);
    expect(second.splits).toHaveLength(1);
  });

  it("refuses a pane past the cap and ignores duplicates", () => {
    let state = added(addPaneBeside(EMPTY_SPLIT_PANES_STATE, a, b, newId));
    state = added(addPaneBeside(state, a, c, newId));
    state = added(addPaneBeside(state, a, d, newId));
    expect(findSplitForThread(state, a)?.panes).toHaveLength(MAX_SPLIT_PANES);
    expect(addPaneBeside(state, a, e, newId).kind).toBe("full");
    expect(addPaneBeside(state, a, c, newId).kind).toBe("unchanged");
    expect(addPaneBeside(state, a, a, newId).kind).toBe("unchanged");
  });

  it("replaces a pane, or swaps two panes of the same split", () => {
    const state = added(addPaneBeside(EMPTY_SPLIT_PANES_STATE, a, b, newId));
    expect(findSplitForThread(replacePane(state, b, c), a)?.panes).toEqual([a, c]);
    expect(findSplitForThread(replacePane(state, b, a), a)?.panes).toEqual([b, a]);
  });

  it("removing a pane from a two-pane split returns both threads to full view", () => {
    const state = added(addPaneBeside(EMPTY_SPLIT_PANES_STATE, a, b, newId));
    expect(removeThreadFromSplits(state, b).splits).toEqual([]);
  });

  it("keeps dragged ratios within bounds", () => {
    const ratios = resizeRatios([0.5, 0.5], 0, 0.9);
    expect(ratios[0]).toBeCloseTo(0.85);
    expect(ratios[1]).toBeCloseTo(0.15);
    expect(normalizeRatios([1, 1, 1], 2)).toEqual([0.5, 0.5]);
  });

  it("sanitizes persisted state", () => {
    const state = sanitizeSplitPanesState({
      splits: [
        { id: "x", panes: [a, b, a], ratios: [3, 1] },
        { id: "y", panes: [b, c] },
        { id: "z", panes: "nope" },
      ],
    });
    expect(state.splits).toHaveLength(1);
    expect(state.splits[0]?.panes).toEqual([a, b]);
    expect(state.splits[0]?.ratios[0]).toBeCloseTo(0.75);
  });
});

describe("pixel-bounded resizing", () => {
  it("keeps a dragged pane at a width the row can draw", () => {
    // 900px for two panes of at least 320px: no pane below 320/900 of the row.
    const min = feasibleMinFraction(900, 2)!;
    expect(min).toBeCloseTo(320 / 900);
    const [left] = resizeRatios([0.5, 0.5], 0, -0.45, min);
    expect(left).toBeCloseTo(320 / 900);
  });

  it("turns resizing off when the panes overflow the row at their minimum width", () => {
    expect(feasibleMinFraction(1200, 4)).toBeNull();
    expect(feasibleMinFraction(1280, 4)).toBe(0.25);
  });
});

describe("lifecycle reconciliation", () => {
  const split = { id: "s", panes: [a, b, c], ratios: [0.5, 0.25, 0.25] };
  const remove: PaneLifecycleVerdict = { kind: "remove" };

  it("swaps a moved thread in place and keeps the ratios", () => {
    const moved = scopeThreadRef("env-2" as EnvironmentId, ThreadId.make("b2"));
    const next = reconcileSplits(
      { splits: [split] },
      new Map([[keyOf(b), { kind: "replace", to: moved } as const]]),
    );
    expect(next.splits[0]!.panes).toEqual([a, moved, c]);
    expect(next.splits[0]!.ratios).toEqual([0.5, 0.25, 0.25]);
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
      { splits: [split, { id: "t", panes: [d, e], ratios: [0.5, 0.5] }] },
      new Map([[keyOf(a), { kind: "replace", to: d } as const]]),
    );
    expect(next.splits.map((entry) => entry.panes)).toEqual([
      [b, c],
      [d, e],
    ]);
  });

  it("routes a departed pane to its destination, else its right, else its left neighbour", () => {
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
