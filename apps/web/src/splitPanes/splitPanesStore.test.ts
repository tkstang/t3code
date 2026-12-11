import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import { afterEach, expect, it } from "vite-plus/test";

import { useSplitPanesStore } from "./splitPanesStore";
import { leaf } from "./splitTree";

const ref = (id: string) => scopeThreadRef("env-1" as EnvironmentId, ThreadId.make(id));
const [a, b, c, d] = [ref("a"), ref("b"), ref("c"), ref("d")];
const store = useSplitPanesStore.getState;

function expandAOf(...refs: ReadonlyArray<typeof a>) {
  useSplitPanesStore.setState({
    splits: [
      {
        id: "split",
        root: {
          kind: "branch",
          axis: "row",
          children: refs.map((pane) => ({ weight: 1 / refs.length, node: leaf(pane) })),
        },
      },
    ],
  });
  store().setExpanded(a);
}

afterEach(() => useSplitPanesStore.setState({ splits: [], expandedKey: null, routeForward: null }));

it("a pane stays expanded while it is in a split, whatever leaves beside it", () => {
  expandAOf(a, b, c);
  store().reconcile(b, { kind: "remove" }, false);
  expect(store().expandedKey).toBe(scopedThreadKey(a));
  // The last other pane leaves, which ends the split: a later split must not open expanded.
  store().removeThread(c);
  expect(store().splits).toEqual([]);
  expect(store().expandedKey).toBeNull();
});

it("a thread that joins the split shows the grid", () => {
  expandAOf(a, b);
  store().place(a, [c], { mode: "half", path: [], side: "right" });
  expect(store().expandedKey).toBeNull();
  store().setExpanded(a);
  store().replacePane(b, d);
  expect(store().expandedKey).toBeNull();
});
