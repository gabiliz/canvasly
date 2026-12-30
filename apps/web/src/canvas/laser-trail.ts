import { type Camera, worldToScreen } from './camera.ts';
import styles from './canvas-view.module.css';
import type { CanvasEngine } from './engine.ts';
import { distance, type Point } from './geometry.ts';

/** In screen pixels, so that it is the same for everyone at any zoom. */
const WIDTH = 6;
const SVG = 'http://www.w3.org/2000/svg';

/**
 * One trail, as an SVG with a path between every two points. They are not on the canvases, so
 * nothing else is drawn again while someone points.
 */
export class LaserTrail {
  readonly node = document.createElementNS(SVG, 'svg');

  constructor(color?: string) {
    this.node.setAttribute('class', styles.laser ?? '');
    this.node.setAttribute('aria-hidden', 'true');
    if (color) this.node.style.color = color;
  }

  /** It fades by getting thinner towards its oldest point, or not at all with less motion. */
  draw(points: readonly Point[], camera: Camera): void {
    const fades = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const pieces = curveThrough(points.map((point) => worldToScreen(camera, point)));
    const total = pieces.reduce((sum, { length }) => sum + length, 0);
    let drawn = 0;
    pieces.forEach(({ d, length }, index) => {
      const path = this.node.children[index] ?? this.node.appendChild(createPath());
      drawn += length;
      const width = fades && total > 0 ? (WIDTH * drawn) / total : WIDTH;
      path.setAttribute('d', d);
      path.setAttribute('stroke-width', width.toFixed(2));
    });
    while (this.node.children.length > pieces.length) this.node.lastElementChild?.remove();
  }
}

/** Shows the trail of this person, on top of the canvases that are in the container. */
export function showLaser(
  container: HTMLElement,
  engine: CanvasEngine,
  color?: string,
): () => void {
  let trail: LaserTrail | null = null;
  const draw = () => {
    const { points } = engine.laser;
    if (points.length === 0) {
      trail?.node.remove();
      trail = null;
      return;
    }
    if (!trail) {
      trail = new LaserTrail(color);
      container.append(trail.node);
    }
    trail.draw(points, engine.store.getState().camera);
  };
  const unsubscribe = [
    engine.laser.subscribe(draw),
    engine.store.subscribe((state, before) => {
      if (trail && state.camera !== before.camera) draw();
    }),
  ];
  return () => {
    for (const stop of unsubscribe) stop();
    trail?.node.remove();
  };
}

const createPath = () => document.createElementNS(SVG, 'path');

interface Piece {
  readonly d: string;
  readonly length: number;
}

/**
 * A smooth curve that goes through every point, because few of them have to look like the movement
 * of a hand: a centripetal Catmull-Rom spline, which makes no loops of its own at a corner.
 */
export function curveThrough(points: readonly Point[]): Piece[] {
  const [first] = points;
  // A click. The round ends make it a dot.
  if (first && points.length === 1) return [{ d: `M${at(first)}L${at(first)}`, length: 0 }];
  return points.slice(1).map((end, index) => {
    const start = points[index] as Point;
    const length = distance(start, end);
    const from = control(points[index - 1] ?? start, start, end);
    const to = control(points[index + 2] ?? end, end, start);
    return { d: `M${at(start)}C${at(from)} ${at(to)} ${at(end)}`, length };
  });
}

/** Of the Bézier curve from `point` to `next`, next to `point`. */
function control(before: Point, point: Point, next: Point): Point {
  const a = Math.sqrt(distance(before, point));
  const b = Math.sqrt(distance(point, next));
  if (a === 0 || b === 0) return point;
  const along = (axis: 'x' | 'y') =>
    (a * a * next[axis] - b * b * before[axis] + (2 * a * a + 3 * a * b + b * b) * point[axis]) /
    (3 * a * (a + b));
  return { x: along('x'), y: along('y') };
}

const at = ({ x, y }: Point) => `${x.toFixed(1)} ${y.toFixed(1)}`;
