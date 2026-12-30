/** The trail of the laser pointer: where the pointer has been in the last second. */
import { MAX_LASER_POINTS } from '@canvasly/shared';
import { clamp, distance, distanceToSegment, type Point } from './geometry.ts';

/** How long each part of the trail stays, in milliseconds. */
export const LASER_DURATION = 1_000;
/**
 * How much the space between two points counts against the shape that is lost without the one in the
 * middle. With nothing, all of the points would go to the corners.
 */
const SPACING = 0.05;
/**
 * How many points are kept to choose from. Choosing again each time from more than what is shown
 * spreads them well, because one that was left out before can come back.
 */
const KEPT_POINTS = 128;

interface TimedPoint extends Point {
  readonly at: number;
}

/**
 * What the person who points sees and what the others get, so both are the same. Only this side has
 * a clock: it takes the old points out, and the others draw what is left.
 */
export class Laser {
  #kept: TimedPoint[] = [];
  /** Where the pointer is, also when the trail is gone and the button is still down. */
  #last: Point | null = null;
  #points: readonly Point[] = [];
  readonly #listeners = new Set<() => void>();
  #frame = 0;

  /** The oldest first, and at most as many as a message can have. */
  get points(): readonly Point[] {
    return this.#points;
  }

  /** Runs every time that the points change. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Continues the trail. The zoom says how much of the coordinates can be seen. */
  add(path: readonly Point[], zoom: number): void {
    const at = performance.now();
    let isLonger = false;
    for (const each of path) {
      const point = roundPoint(each, zoom);
      // Releasing the button gives the same place again, which is not a movement.
      if (this.#last?.x === point.x && this.#last.y === point.y) continue;
      this.#last = point;
      isLonger = true;
      this.#kept.push({ ...point, at });
      thin(this.#kept, KEPT_POINTS);
    }
    if (!isLonger) return;
    this.#requestFrame();
    this.#changed();
  }

  clear(): void {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#last = null;
    if (this.#kept.length === 0) return;
    this.#kept = [];
    this.#changed();
  }

  #changed(): void {
    const shown = [...this.#kept];
    thin(shown, MAX_LASER_POINTS);
    this.#points = shown.map(({ x, y }) => ({ x, y }));
    for (const listener of this.#listeners) listener();
  }

  /** Only while there is a trail. */
  #requestFrame(): void {
    if (this.#frame !== 0 || this.#kept.length === 0) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      const since = performance.now() - LASER_DURATION;
      const left = this.#kept.filter(({ at }) => at > since);
      const isShorter = left.length < this.#kept.length;
      this.#kept = left;
      this.#requestFrame();
      if (isShorter) this.#changed();
    });
  }
}

/** To about a tenth of a pixel, because every digit is sent many times per second. */
function roundPoint({ x, y }: Point, zoom: number): Point {
  const scale = 10 ** clamp(Math.round(Math.log10(zoom)) + 1, 0, 3);
  return { x: Math.round(x * scale) / scale, y: Math.round(y * scale) / scale };
}

/** Takes out the points that the trail misses the least, until there are so many. The ends stay. */
function thin(points: Point[], count: number): void {
  if (points.length <= count) return;
  // Without one, the cost only changes for the two that were beside it.
  const costs = points.map((_, index) => costOf(points, index));
  while (points.length > count) {
    let cheapest = 0;
    costs.forEach((cost, index) => {
      if (cost < (costs[cheapest] as number)) cheapest = index;
    });
    points.splice(cheapest, 1);
    costs.splice(cheapest, 1);
    for (const index of [cheapest - 1, cheapest]) costs[index] = costOf(points, index);
  }
}

function costOf(points: readonly Point[], index: number): number {
  const [before, point, after] = [points[index - 1], points[index], points[index + 1]];
  if (!before || !point || !after) return Number.POSITIVE_INFINITY;
  return (
    distanceToSegment(point, before, after) +
    SPACING * (distance(before, point) + distance(point, after))
  );
}
