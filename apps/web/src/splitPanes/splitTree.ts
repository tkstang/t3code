import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";

/**
 * The layout of one split: a tree of rows and columns whose leaves are thread panes. Pure functions
 * only. The weighted tree, its canonical form and the edge-band hit test are adapted from
 * NickoGNS/t3code `fork/split-view` (MIT).
 */

/** "row" places children side by side, "column" stacks them. */
export type Axis = "row" | "column";
export type Side = "left" | "right" | "top" | "bottom";

export interface PaneLeaf {
  readonly kind: "leaf";
  readonly ref: ScopedThreadRef;
}
export interface PaneChild {
  /** Share of the parent along its axis. `normalize` makes siblings sum to 1. */
  readonly weight: number;
  readonly node: PaneNode;
}
export interface PaneBranch {
  readonly kind: "branch";
  readonly axis: Axis;
  /** At least two, and none is a branch of the same axis: `normalize` flattens those. */
  readonly children: ReadonlyArray<PaneChild>;
}
export type PaneNode = PaneLeaf | PaneBranch;

/** Child indexes from the root. The root is `[]`. */
export type PanePath = ReadonlyArray<number>;

/**
 * Where dropped threads go, relative to the node at `path`. "half" shares that node's own space.
 * "beside" adds full panes next to it, and every pane of its row or column gives up some room.
 */
export interface Placement {
  readonly mode: "half" | "beside";
  readonly path: PanePath;
  readonly side: Side;
}

/** Smallest a pane is drawn, in CSS pixels. A grid with no room for that scrolls. */
export const MIN_PANE_PX = { row: 320, column: 240 } as const satisfies Record<Axis, number>;

export const leaf = (ref: ScopedThreadRef): PaneLeaf => ({ kind: "leaf", ref });
export const sideAxis = (side: Side): Axis =>
  side === "left" || side === "right" ? "row" : "column";
const isBefore = (side: Side) => side === "left" || side === "top";

/** Every pane's leaf, left to right and top to bottom. */
export function leavesOf(node: PaneNode): ReadonlyArray<PaneLeaf> {
  return node.kind === "leaf" ? [node] : node.children.flatMap((child) => leavesOf(child.node));
}

export function pathOf(node: PaneNode, ref: ScopedThreadRef): PanePath | null {
  if (node.kind === "leaf") return scopedThreadKey(node.ref) === scopedThreadKey(ref) ? [] : null;
  for (const [index, child] of node.children.entries()) {
    const path = pathOf(child.node, ref);
    if (path !== null) return [index, ...path];
  }
  return null;
}

function nodeAt(root: PaneNode, path: PanePath): PaneNode | null {
  let node: PaneNode | undefined = root;
  for (const index of path) {
    node = node.kind === "branch" ? node.children[index]?.node : undefined;
    if (node === undefined) return null;
  }
  return node;
}

function updateAt(node: PaneNode, path: PanePath, update: (node: PaneNode) => PaneNode): PaneNode {
  const [index, ...rest] = path;
  if (index === undefined) return update(node);
  if (node.kind === "leaf") return node;
  return {
    ...node,
    children: node.children.map((child, i) =>
      i === index ? { ...child, node: updateAt(child.node, rest, update) } : child,
    ),
  };
}

/** One canonical form: a one-child branch is its child, and nested branches of one axis are one. */
export function normalize(node: PaneNode): PaneNode {
  if (node.kind === "leaf") return node;
  const flat: PaneChild[] = [];
  for (const { weight, node: child } of node.children) {
    const next = normalize(child);
    if (next.kind === "branch" && next.axis === node.axis) {
      for (const grandchild of next.children) {
        flat.push({ weight: weight * grandchild.weight, node: grandchild.node });
      }
    } else {
      flat.push({ weight, node: next });
    }
  }
  if (flat.length === 1) return flat[0]!.node;
  const total = flat.reduce((sum, child) => sum + child.weight, 0);
  return {
    ...node,
    children: flat.map((child) => ({ ...child, weight: child.weight / total })),
  };
}

/**
 * Maps every leaf, dropping those mapped to null. What is left of a branch keeps its proportions.
 * Null when nothing is left.
 */
export function mapLeaves(
  root: PaneNode,
  map: (leaf: PaneLeaf) => PaneLeaf | null,
): PaneNode | null {
  const walk = (node: PaneNode): PaneNode | null => {
    if (node.kind === "leaf") return map(node);
    const children = node.children.flatMap((child) => {
      const next = walk(child.node);
      return next === null ? [] : [{ ...child, node: next }];
    });
    return children.length === 0 ? null : { ...node, children };
  };
  const next = walk(root);
  return next === null ? null : normalize(next);
}

/** Inserts `added` at `placement`. The result is not normalized, so leaves keep their identity. */
function insert(root: PaneNode, placement: Placement, added: ReadonlyArray<PaneLeaf>): PaneNode {
  const { mode, path, side } = placement;
  const axis = sideAxis(side);
  const before = isBefore(side);
  const parent = path.length === 0 ? null : nodeAt(root, path.slice(0, -1));
  if (parent?.kind === "branch" && parent.axis === axis) {
    const index = path.at(-1)!;
    const own = parent.children[index]!;
    // Siblings sum to 1, so a fair share for each new pane is one over the new count.
    const count = parent.children.length + added.length;
    const weight = mode === "half" ? own.weight / (added.length + 1) : 1 / count;
    const scale = mode === "half" ? 1 : parent.children.length / count;
    const fresh = added.map((node) => ({ weight, node }));
    const children = parent.children.flatMap((child, i) => {
      if (i !== index) return [{ ...child, weight: child.weight * scale }];
      const kept = { ...child, weight: mode === "half" ? weight : child.weight * scale };
      return before ? [...fresh, kept] : [kept, ...fresh];
    });
    return updateAt(root, path.slice(0, -1), (node) => ({ ...node, children }) as PaneBranch);
  }
  return updateAt(root, path, (node) => {
    const weight = 1 / (added.length + 1);
    const nodes = before ? [...added, node] : [node, ...added];
    return { kind: "branch", axis, children: nodes.map((child) => ({ weight, node: child })) };
  });
}

/** The refs a placement moves: a pane cannot take half of itself, so there its own thread stays. */
function movingRefs(
  root: PaneNode,
  placement: Placement,
  refs: ReadonlyArray<ScopedThreadRef>,
): ReadonlyArray<ScopedThreadRef> {
  const target = nodeAt(root, placement.path);
  if (placement.mode === "beside" || target?.kind !== "leaf") return refs;
  const targetKey = scopedThreadKey(target.ref);
  return refs.filter((ref) => scopedThreadKey(ref) !== targetKey);
}

/**
 * Opens `refs` at `placement`. One that already has a pane in this tree moves there. Null when
 * nothing would change: the placement is gone, or a pane was dropped on its own half.
 */
export function placeRefs(
  root: PaneNode,
  placement: Placement,
  refs: ReadonlyArray<ScopedThreadRef>,
): PaneNode | null {
  const moving = movingRefs(root, placement, refs);
  if (nodeAt(root, placement.path) === null || moving.length === 0) return null;
  const keys = new Set(moving.map(scopedThreadKey));
  const old = new Set(leavesOf(root).filter((node) => keys.has(scopedThreadKey(node.ref))));
  const inserted = insert(root, placement, moving.map(leaf));
  return mapLeaves(inserted, (node) => (old.has(node) ? null : node));
}

/**
 * The places a drop at `side` of the pane at `path` can go, innermost first: half of the pane, then
 * a full pane beside it, then beside each row or column whose own edge lies along that side.
 */
export function placementsAt(root: PaneNode, path: PanePath, side: Side): ReadonlyArray<Placement> {
  const axis = sideAxis(side);
  const places: Placement[] = [{ mode: "half", path, side }];
  for (let depth = path.length; depth > 0; depth -= 1) {
    const parent = nodeAt(root, path.slice(0, depth - 1));
    if (parent?.kind !== "branch") return places;
    if (parent.axis !== axis) continue;
    places.push({ mode: "beside", path: path.slice(0, depth), side });
    const index = path[depth - 1]!;
    if (index !== (isBefore(side) ? 0 : parent.children.length - 1)) return places;
  }
  if (root.kind === "branch" && root.axis !== axis) places.push({ mode: "beside", path: [], side });
  return places;
}

/** Room a node needs along `axis` for every pane in it to reach its minimum. */
export function minExtent(node: PaneNode, axis: Axis): number {
  if (node.kind === "leaf") return MIN_PANE_PX[axis];
  const extents = node.children.map((child) => minExtent(child.node, axis));
  return node.axis === axis
    ? extents.reduce((sum, extent) => sum + extent, 0)
    : Math.max(...extents);
}

/** Raises each weight to its floor; the rest share what is left in proportion. */
function raiseToFloors(
  weights: ReadonlyArray<number>,
  floors: ReadonlyArray<number>,
): ReadonlyArray<number> {
  const floorTotal = floors.reduce((sum, floor) => sum + floor, 0);
  if (floorTotal >= 1) return floors.map((floor) => floor / floorTotal);
  const held = new Set<number>();
  for (;;) {
    let room = 1;
    let free = 0;
    weights.forEach((weight, i) => {
      if (held.has(i)) room -= floors[i]!;
      else free += weight;
    });
    const next = weights.map((weight, i) => (held.has(i) ? floors[i]! : (weight / free) * room));
    const low = next.flatMap((value, i) => (!held.has(i) && value < floors[i]! - 1e-9 ? [i] : []));
    if (low.length === 0) return next;
    for (const index of low) held.add(index);
  }
}

export interface PxSize {
  readonly width: number;
  readonly height: number;
}

/** The size the grid is drawn at: the area it has, or more when its panes need it (it scrolls). */
export function gridSize(root: PaneNode, area: PxSize): PxSize {
  return {
    width: Math.max(area.width, minExtent(root, "row")),
    height: Math.max(area.height, minExtent(root, "column")),
  };
}

/** `root` as it is drawn at `size`: no pane under its minimum, whatever the saved weights say. */
export function fitTree(node: PaneNode, size: PxSize): PaneNode {
  if (node.kind === "leaf") return node;
  const extent = node.axis === "row" ? size.width : size.height;
  if (!(extent > 0)) return node;
  const weights = raiseToFloors(
    node.children.map((child) => child.weight),
    node.children.map((child) => minExtent(child.node, node.axis) / extent),
  );
  return {
    ...node,
    children: node.children.map((child, i) => {
      const weight = weights[i]!;
      const inner =
        node.axis === "row"
          ? { ...size, width: size.width * weight }
          : { ...size, height: size.height * weight };
      return { weight, node: fitTree(child.node, inner) };
    }),
  };
}

/** Fractions of the grid, 0 to 1. */
export interface FracRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface PaneDivider {
  /** The branch it belongs to, and the child before it. */
  readonly path: PanePath;
  readonly index: number;
  readonly axis: Axis;
  readonly branchRect: FracRect;
  /** Where the boundary sits along the branch, as a fraction of it. */
  readonly position: number;
}

export interface TreeGeometry {
  readonly panes: ReadonlyMap<string, FracRect>;
  readonly dividers: ReadonlyArray<PaneDivider>;
}

export function treeGeometry(root: PaneNode): TreeGeometry {
  const panes = new Map<string, FracRect>();
  const dividers: PaneDivider[] = [];
  const walk = (node: PaneNode, rect: FracRect, path: PanePath) => {
    if (node.kind === "leaf") {
      panes.set(scopedThreadKey(node.ref), rect);
      return;
    }
    let offset = 0;
    node.children.forEach((child, index) => {
      const { weight } = child;
      walk(
        child.node,
        node.axis === "row"
          ? { ...rect, x: rect.x + offset * rect.w, w: weight * rect.w }
          : { ...rect, y: rect.y + offset * rect.h, h: weight * rect.h },
        [...path, index],
      );
      offset += weight;
      if (index < node.children.length - 1) {
        dividers.push({ path, index, axis: node.axis, branchRect: rect, position: offset });
      }
    });
  };
  walk(root, { x: 0, y: 0, w: 1, h: 1 }, []);
  return { panes, dividers };
}

/**
 * Moves the boundary after child `index` of the branch at `path` to `position`, a fraction of that
 * branch, which is `extentPx` long. Only the two children beside it change, and neither goes under
 * the room its own panes need. Returns `root` itself when nothing can move.
 */
export function resizeBranch(
  root: PaneNode,
  divider: Pick<PaneDivider, "path" | "index">,
  position: number,
  extentPx: number,
): PaneNode {
  const branch = nodeAt(root, divider.path);
  if (branch?.kind !== "branch" || !(extentPx > 0) || !Number.isFinite(position)) return root;
  const first = branch.children[divider.index];
  const second = branch.children[divider.index + 1];
  if (first === undefined || second === undefined) return root;
  const start = branch.children
    .slice(0, divider.index)
    .reduce((sum, child) => sum + child.weight, 0);
  const pair = first.weight + second.weight;
  const firstMin = minExtent(first.node, branch.axis) / extentPx;
  const secondMin = minExtent(second.node, branch.axis) / extentPx;
  if (firstMin + secondMin >= pair) return root;
  const next = Math.min(pair - secondMin, Math.max(firstMin, position - start));
  if (Math.abs(next - first.weight) < 1e-6) return root;
  return updateAt(root, divider.path, (node) => ({
    ...(node as PaneBranch),
    children: branch.children.map((child, i) =>
      i === divider.index
        ? { ...child, weight: next }
        : i === divider.index + 1
          ? { ...child, weight: pair - next }
          : child,
    ),
  }));
}

/** `root` with the shares the branch at `path` has in `from`, a tree of the same shape. */
export function withBranchWeights(root: PaneNode, from: PaneNode, path: PanePath): PaneNode {
  const source = nodeAt(from, path);
  return updateAt(root, path, (node) =>
    node.kind === "leaf" || source?.kind !== "branch"
      ? node
      : {
          ...node,
          children: node.children.map((child, i) => ({
            ...child,
            weight: source.children[i]?.weight ?? child.weight,
          })),
        },
  );
}

/** Gives every child of the branch at `path` the same share. */
export function equalizeBranch(root: PaneNode, path: PanePath): PaneNode {
  return updateAt(root, path, (node) =>
    node.kind === "leaf"
      ? node
      : {
          ...node,
          children: node.children.map((child) => ({ ...child, weight: 1 / node.children.length })),
        },
  );
}

export interface PxRect extends PxSize {
  readonly left: number;
  readonly top: number;
}

export type DropHit =
  | { readonly kind: "place"; readonly placement: Placement; readonly preview: FracRect }
  /** The thread takes this pane: in its middle, or near an edge where no new pane fits. */
  | { readonly kind: "show"; readonly noRoom: boolean };

/** How near an edge a drop must land to split there, as a share of the pane. */
const EDGE_BAND = 1 / 3;
/** Depth of each band along an edge that adds a full pane rather than halving this one. */
export const BESIDE_BAND_PX = 32;
/**
 * What dropping `dragged` at `point` in one pane does. `pane` is the part of it that takes drops
 * (its composer takes its own), `grid` the size the tree is drawn at and `area` the part of it in
 * view. `placeable` is what of `dragged` the pane cap leaves room for. Null when the drop would do nothing, as for a pane dropped on
 * itself, so a slip while clicking its title cannot rearrange the grid.
 */
export function resolveDrop(input: {
  readonly root: PaneNode;
  readonly ref: ScopedThreadRef;
  readonly pane: PxRect;
  readonly grid: PxSize;
  readonly area: PxSize;
  readonly point: { readonly x: number; readonly y: number };
  readonly dragged: ReadonlyArray<ScopedThreadRef>;
  readonly placeable: ReadonlyArray<ScopedThreadRef>;
}): DropHit | null {
  const { root, pane, point, dragged } = input;
  const path = pathOf(root, input.ref);
  const own = scopedThreadKey(input.ref);
  if (path === null || (dragged.length === 1 && scopedThreadKey(dragged[0]!) === own)) return null;
  const inSplit = root.kind === "branch";
  const px: Record<Side, number> = {
    left: point.x - pane.left,
    right: pane.left + pane.width - point.x,
    top: point.y - pane.top,
    bottom: pane.top + pane.height - point.y,
  };
  const share = (side: Side) =>
    Math.max(0, px[side]) / Math.max(1, sideAxis(side) === "row" ? pane.width : pane.height);
  const sides = (["left", "right", "top", "bottom"] as const)
    .filter((side) => !inSplit || share(side) < EDGE_BAND)
    .toSorted((a, b) => share(a) - share(b));
  for (const side of sides) {
    const places = placementsAt(root, path, side);
    // Outermost at the very edge, then inward one band at a time, then half of this pane.
    const band = Math.floor(Math.max(0, px[side]) / BESIDE_BAND_PX);
    const picked = places[Math.max(0, places.length - 1 - band)]!;
    for (const placement of [picked, ...places.filter((place) => place !== picked)]) {
      const preview = previewPlacement(root, placement, input.placeable, input.grid, input.area);
      if (preview !== null) return { kind: "place", placement, preview };
    }
  }
  return inSplit ? { kind: "show", noRoom: sides.length > 0 } : null;
}

/**
 * The place `refs` take together once dropped, as fractions of `grid`, or null when that needs a
 * larger grid. A grid that scrolls in its `area` can shrink when a pane moves.
 */
export function previewPlacement(
  root: PaneNode,
  placement: Placement,
  refs: ReadonlyArray<ScopedThreadRef>,
  grid: PxSize,
  area: PxSize = grid,
): FracRect | null {
  const next = placeRefs(root, placement, refs);
  if (next === null) return null;
  if (minExtent(next, "row") > grid.width || minExtent(next, "column") > grid.height) return null;
  const size = gridSize(next, area);
  const { panes } = treeGeometry(fitTree(next, size));
  const rects = movingRefs(root, placement, refs).flatMap(
    (ref) => panes.get(scopedThreadKey(ref)) ?? [],
  );
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  const scaleX = size.width / grid.width;
  const scaleY = size.height / grid.height;
  return {
    x: x * scaleX,
    y: y * scaleY,
    w: (Math.max(...rects.map((rect) => rect.x + rect.w)) - x) * scaleX,
    h: (Math.max(...rects.map((rect) => rect.y + rect.h)) - y) * scaleY,
  };
}
