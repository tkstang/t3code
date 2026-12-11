import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  BESIDE_BAND_PX,
  fitTree,
  gridSize,
  leaf,
  MIN_PANE_PX,
  type PaneNode,
  pathOf,
  placementsAt,
  placeRefs,
  resizeBranch,
  resolveDrop,
  type Side,
  treeGeometry,
} from "./splitTree";

const ref = (id: string) => scopeThreadRef("env-1" as EnvironmentId, ThreadId.make(id));
const branch = (axis: "row" | "column", ...nodes: PaneNode[]): PaneNode => ({
  kind: "branch",
  axis,
  children: nodes.map((node) => ({ weight: 1 / nodes.length, node })),
});
const row = (...nodes: PaneNode[]) => branch("row", ...nodes);
const column = (...nodes: PaneNode[]) => branch("column", ...nodes);
const [A, B, C, D] = ["a", "b", "c", "d"].map((id) => leaf(ref(id))) as [
  PaneNode,
  PaneNode,
  PaneNode,
  PaneNode,
];

/** A tree as text: `a | (b / c)` is A beside a column of B over C. */
function show(node: PaneNode | null): string {
  if (node === null) return "nothing";
  if (node.kind === "leaf") return node.ref.threadId;
  const parts = node.children.map((child) =>
    child.node.kind === "leaf" ? show(child.node) : `(${show(child.node)})`,
  );
  return parts.join(node.axis === "row" ? " | " : " / ");
}
const widths = (node: PaneNode | null) =>
  node?.kind === "branch" ? node.children.map((child) => Number(child.weight.toFixed(3))) : [];

/** Every layout a drop of D at `side` of `id` can make, innermost first. */
const outcomes = (root: PaneNode, id: string, side: Side) =>
  placementsAt(root, pathOf(root, ref(id))!, side).map((place) =>
    placeRefs(root, place, [ref("d")]),
  );

describe("placing a thread", () => {
  it("splits a lone pane on each side", () => {
    const sides = ["left", "right", "top", "bottom"] as const;
    expect(sides.map((side) => outcomes(A, "a", side).map(show))).toEqual([
      ["d | a"],
      ["a | d"],
      ["d / a"],
      ["a / d"],
    ]);
  });

  it("halves a pane of a row, or adds a full pane beside it that they all make room for", () => {
    const [half, beside, ...rest] = outcomes(row(A, B), "a", "right");
    expect([show(half!), widths(half!)]).toEqual(["a | d | b", [0.25, 0.25, 0.5]]);
    expect([show(beside!), widths(beside!)]).toEqual(["a | d | b", [0.333, 0.333, 0.333]]);
    expect(rest).toEqual([]);
  });

  it("offers a row inside a column, and a full row under every column", () => {
    expect(outcomes(row(A, B), "b", "bottom").map(show)).toEqual(["a | (b / d)", "(a | b) / d"]);
  });

  it("offers a full column beside a stack from any pane along that edge", () => {
    const root = row(A, column(B, C));
    expect(outcomes(root, "c", "right").map(show)).toEqual([
      "a | (b / (c | d))",
      "a | (b / c) | d",
    ]);
    expect(outcomes(root, "b", "left").map(show)).toEqual(["a | ((d | b) / c)", "a | d | (b / c)"]);
    // B's lower edge is inside the stack, so there is no full row to add there.
    expect(outcomes(root, "b", "bottom").map(show)).toEqual(["a | (b / d / c)", "a | (b / d / c)"]);
  });

  it("moves a pane that is already open, and collapses what it leaves", () => {
    const root = row(A, column(B, C));
    const place = (id: string, side: Side, to: number, dropped: string) =>
      show(placeRefs(root, placementsAt(root, pathOf(root, ref(id))!, side)[to]!, [ref(dropped)]));
    expect(place("a", "bottom", 0, "c")).toBe("(a / c) | b");
    // Dragged to its own outer edge, B leaves the stack for a column of its own.
    expect(place("b", "right", 1, "b")).toBe("a | c | b");
    expect(place("b", "right", 0, "b")).toBe("nothing");
  });
});

describe("drawing and resizing", () => {
  it("places every pane of a grid, with a divider between neighbours", () => {
    const { panes, dividers } = treeGeometry(row(A, column(B, C)));
    expect(panes.get(scopedThreadKey(ref("a")))).toEqual({ x: 0, y: 0, w: 0.5, h: 1 });
    expect(panes.get(scopedThreadKey(ref("c")))).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
    expect(dividers.map(({ path, axis }) => [path, axis])).toEqual([
      [[], "row"],
      [[1], "column"],
    ]);
  });

  it("raises a pane under its minimum and scrolls when they cannot all fit", () => {
    const saved = resizeBranch(row(A, B, C), { path: [], index: 1 }, 0.9, 4000);
    expect(widths(saved)).toEqual([0.333, 0.567, 0.1]);
    const drawn = widths(fitTree(saved, { width: 1600, height: 900 }));
    expect(drawn[2]).toBe(MIN_PANE_PX.row / 1600);
    expect(drawn[0]! + drawn[1]! + drawn[2]!).toBeCloseTo(1);
    expect(gridSize(saved, { width: 700, height: 900 })).toEqual({
      width: 3 * MIN_PANE_PX.row,
      height: 900,
    });
  });

  it("stops a divider where the panes beside it need the room, nested ones included", () => {
    const root = row(A, column(B, row(C, D)));
    const size = 1600;
    const moved = resizeBranch(root, { path: [], index: 0 }, 0.95, size);
    expect(widths(moved)[1]).toBe((2 * MIN_PANE_PX.row) / size);
    // No room at all: the tree comes back untouched, so nothing is saved.
    expect(resizeBranch(root, { path: [], index: 0 }, 0.95, 3 * MIN_PANE_PX.row)).toBe(root);
  });
});

describe("where a drop lands", () => {
  const big = { width: 1600, height: 1000 };
  /** What dropping `dragged` at a point of pane `id` does: its mode and the layout it makes. */
  const drop = (
    root: PaneNode,
    id: string,
    x: number,
    y: number,
    { dragged = ["d"], grid = big }: { dragged?: string[]; grid?: typeof big } = {},
  ) => {
    const rect = treeGeometry(root).panes.get(scopedThreadKey(ref(id)))!;
    const refs = dragged.map(ref);
    const hit = resolveDrop({
      root,
      ref: ref(id),
      pane: {
        left: rect.x * grid.width,
        top: rect.y * grid.height,
        width: rect.w * grid.width,
        height: rect.h * grid.height,
      },
      grid,
      point: { x, y },
      dragged: refs,
    });
    if (hit === null) return "nothing";
    if (hit.kind === "show") return hit.noRoom ? "show (no room)" : "show";
    const next = placeRefs(root, hit.placement, refs)!;
    if (refs.length === 1) {
      // The preview is exactly where the pane is then drawn.
      const drawn = treeGeometry(fitTree(next, grid)).panes.get(scopedThreadKey(refs[0]!));
      expect(hit.preview).toEqual({
        ...drawn,
        w: expect.closeTo(drawn!.w),
        h: expect.closeTo(drawn!.h),
      });
    }
    return `${hit.placement.mode}: ${show(next)}`;
  };

  it("splits a lone pane toward the nearest edge, wherever the drop is", () => {
    expect(drop(A, "a", 60, 500)).toBe("half: d | a");
    expect(drop(A, "a", 1000, 480)).toBe("half: a | d");
    expect(drop(A, "a", 800, 200)).toBe("half: d / a");
    expect(drop(A, "a", 800, 900)).toBe("half: a / d");
  });

  it("in a split, adds a full pane at the very edge, halves further in, shows in the middle", () => {
    const root = row(A, B);
    const middle = 1200;
    expect(drop(root, "b", middle, 1000 - BESIDE_BAND_PX / 2)).toBe("beside: (a | b) / d");
    expect(drop(root, "b", middle, 1000 - BESIDE_BAND_PX * 2)).toBe("half: a | (b / d)");
    expect(drop(root, "b", 800 + BESIDE_BAND_PX / 2, 500)).toBe("beside: a | d | b");
    expect(drop(root, "b", 800 + BESIDE_BAND_PX * 2, 500)).toBe("half: a | d | b");
    expect(drop(root, "b", middle, 500)).toBe("show");
  });

  it("previews the place the saved weights give, not the ones raised to fit", () => {
    const saved = resizeBranch(row(A, B), { path: [], index: 0 }, 0.1, 4000);
    expect(drop(saved, "a", 5, 500)).toBe("beside: d | a | b");
  });

  it("offers only what leaves every pane its minimum, and says when an edge has no room", () => {
    // Half of a 400px column is too narrow, so its neighbours give up the rest; a sixth cannot fit.
    const four = row(A, B, C, leaf(ref("x")));
    expect(drop(four, "a", 60, 500)).toBe("half: d | a | b | c | x");
    const five = row(A, B, C, leaf(ref("x")), leaf(ref("y")));
    expect(drop(five, "a", 60, 500)).toBe("show (no room)");
    expect(drop(four, "a", 60, 500, { dragged: [] })).toBe("show (no room)");
  });

  it("moves an open pane where a new one would not fit, and leaves one dropped on itself", () => {
    const five = row(A, B, C, leaf(ref("x")), leaf(ref("y")));
    expect(drop(five, "a", 10, 500, { dragged: ["c"] })).toBe("beside: c | a | b | x | y");
    expect(drop(five, "a", 10, 10, { dragged: ["a"] })).toBe("nothing");
  });
});
