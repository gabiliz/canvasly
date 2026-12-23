import type { Bounds } from './geometry.ts';

export const GRID_SIZE = 20;

/** A line that shows what the moving edge is aligned with. `axis` is the coordinate that matches. */
export interface Guide {
  readonly axis: 'x' | 'y';
  readonly at: number;
  readonly from: number;
  readonly to: number;
}

export interface Snap {
  readonly dx: number;
  readonly dy: number;
  readonly guides: readonly Guide[];
}

/** The coordinates that may snap, for example the left, middle and right of what is moving. */
export interface SnapEdges {
  readonly x: readonly number[];
  readonly y: readonly number[];
}

export const NO_SNAP: Snap = { dx: 0, dy: 0, guides: [] };

export function snapToGrid(value: number): number {
  return Math.round(value / GRID_SIZE) * GRID_SIZE;
}

/** Moves the first edge of each axis to the nearest grid line. */
export function snapEdgesToGrid(edges: SnapEdges): Snap {
  const offset = ([first]: readonly number[]) =>
    first === undefined ? 0 : snapToGrid(first) - first;
  return { dx: offset(edges.x), dy: offset(edges.y), guides: [] };
}

/** Aligns with the sides and the middle of the nearest target, up to `threshold` away. */
export function snapToElements(
  edges: SnapEdges,
  moving: Bounds,
  targets: readonly Bounds[],
  threshold: number,
): Snap {
  const x = closest(edges.x, targets, threshold, (b) => [b.minX, (b.minX + b.maxX) / 2, b.maxX]);
  const y = closest(edges.y, targets, threshold, (b) => [b.minY, (b.minY + b.maxY) / 2, b.maxY]);
  const dx = x?.offset ?? 0;
  const dy = y?.offset ?? 0;
  const guides: Guide[] = [];
  if (x)
    guides.push({
      axis: 'x',
      at: x.at,
      from: Math.min(moving.minY + dy, x.target.minY),
      to: Math.max(moving.maxY + dy, x.target.maxY),
    });
  if (y)
    guides.push({
      axis: 'y',
      at: y.at,
      from: Math.min(moving.minX + dx, y.target.minX),
      to: Math.max(moving.maxX + dx, y.target.maxX),
    });
  return { dx, dy, guides };
}

function closest(
  edges: readonly number[],
  targets: readonly Bounds[],
  threshold: number,
  linesOf: (target: Bounds) => readonly number[],
) {
  let best: { offset: number; at: number; target: Bounds } | null = null;
  for (const target of targets) {
    for (const at of linesOf(target)) {
      for (const edge of edges) {
        const offset = at - edge;
        if (Math.abs(offset) <= threshold && (!best || Math.abs(offset) < Math.abs(best.offset)))
          best = { offset, at, target };
      }
    }
  }
  return best;
}
