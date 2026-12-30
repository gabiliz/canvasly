/** Which elements the eraser touches on its way between two points. */
import { distance, type Point } from './geometry.ts';
import type { Scene } from './scene.ts';

/** In screen pixels, so the target is the same at any zoom. */
export const ERASER_RADIUS = 6;

const SIZE = ERASER_RADIUS * 2 + 4;
const circle = (stroke: string, width: number) =>
  `<circle cx="${SIZE / 2}" cy="${SIZE / 2}" r="${ERASER_RADIUS}" fill="none" stroke="${stroke}" stroke-width="${width}"/>`;
const CURSOR_IMAGE = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}">${circle('white', 3)}${circle('black', 1)}</svg>`;

/** A circle of the size of the target, with two colors so that it shows on any board. */
export const ERASER_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(CURSOR_IMAGE)}") ${SIZE / 2} ${SIZE / 2}, crosshair`;

/**
 * The elements under the way from one point to another, ends included. At each step only the one on
 * top counts, so what is under it is touched where nothing covers it. The steps are as long as the
 * tolerance, which is shorter than anything that can be hit is wide, and each one asks the index.
 */
export function touchedBy(scene: Scene, from: Point, to: Point, tolerance: number): Set<string> {
  const steps = Math.max(1, Math.ceil(distance(from, to) / tolerance));
  const touched = new Set<string>();
  for (let step = 0; step <= steps; step++) {
    const along = step / steps;
    const point = { x: from.x + (to.x - from.x) * along, y: from.y + (to.y - from.y) * along };
    const hit = scene.hitTest(point, tolerance);
    if (hit) touched.add(hit.id);
  }
  return touched;
}
