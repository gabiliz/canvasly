import { distance, type Point } from './geometry.ts';

/** How two fingers moved: the point that was under the middle of them, where it is now, and how much to zoom. */
export interface PinchMove {
  readonly from: Point;
  readonly to: Point;
  readonly scale: number;
}

/**
 * In screen pixels. Closer than this counts as this far, because from almost nothing any movement
 * would be a huge zoom.
 */
const MIN_DISTANCE = 24;

interface Pair {
  readonly ids: readonly [number, number];
  readonly middle: Point;
  readonly distance: number;
}

/**
 * The fingers on the board, by the id of their pointer. From the moment that there are two, they
 * pinch, and none of them does anything else until all of them are lifted.
 */
export class Fingers {
  readonly #points = new Map<number, Point>();
  /** The two that pinch, as they were at the last `take`. */
  #pair: Pair | null = null;
  #pinched = false;

  get count(): number {
    return this.#points.size;
  }

  /** Two fingers pinched, and one of them or another one is still there. */
  get pinched(): boolean {
    return this.#pinched;
  }

  /** The point between the two that pinch. */
  get middle(): Point | null {
    return this.#pair?.middle ?? null;
  }

  has(id: number): boolean {
    return this.#points.has(id);
  }

  /** Returns whether a pinch starts with this finger. */
  down(id: number, point: Point): boolean {
    const [other] = this.#points.keys();
    this.#points.set(id, point);
    if (this.#pair || other === undefined || other === id) return false;
    this.#pair = this.#measure([other, id]);
    this.#pinched = true;
    return true;
  }

  move(id: number, point: Point): void {
    if (this.#points.has(id)) this.#points.set(id, point);
  }

  up(id: number): void {
    this.#points.delete(id);
    if (this.#pair?.ids.includes(id)) this.#pair = null;
    if (this.#points.size === 0) this.#pinched = false;
  }

  clear(): void {
    this.#points.clear();
    this.#pair = null;
    this.#pinched = false;
  }

  /** What the two did since the last time, or `null` when they did not move. */
  take(): PinchMove | null {
    const before = this.#pair;
    if (!before) return null;
    const now = this.#measure(before.ids);
    this.#pair = now;
    const { x, y } = before.middle;
    if (now.middle.x === x && now.middle.y === y && now.distance === before.distance) return null;
    return { from: before.middle, to: now.middle, scale: now.distance / before.distance };
  }

  #measure(ids: Pair['ids']): Pair {
    const [a, b] = ids.map((id) => this.#points.get(id)) as [Point, Point];
    return {
      ids,
      middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      distance: Math.max(distance(a, b), MIN_DISTANCE),
    };
  }
}
