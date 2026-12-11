import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  addPaneBeside,
  EMPTY_SPLIT_PANES_STATE,
  findSplitForThread,
  MAX_SPLIT_PANES,
  normalizeRatios,
  removeThreadFromSplits,
  replacePane,
  resizeRatios,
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
