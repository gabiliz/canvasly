/**
 * The path of an arrow with right angles. It only depends on where the two ends are now, so everyone
 * gets the same one from the same board, and nobody has to save it.
 */
import type { Bounds, Point } from './geometry.ts';

/** Places for the end of an arrow: right, bottom, left and top, which is also their order. */
export type Ports = readonly [Point, Point, Point, Point];

export interface RouteEnd {
  /** The middle of the element, or the end itself when it is free. */
  readonly at: Point;
  /** The element that it is attached to. A free end is not in the way of anything. */
  readonly bounds: Bounds | null;
  /** Just outside of the middle of each side. For a free end, all of them are the end. */
  readonly ports: Ports;
}

export function freeEnd(at: Point): RouteEnd {
  return { at, bounds: null, ports: [at, at, at, at] };
}

/** Two ends closer than this to the same line are on it, or there would be a step in the arrow. */
const SAME_LINE = 0.5;
/** Rounding, which must not decide between two paths that are as long. */
const ROUNDING = 1e-3;
/** Longer than the head, so that some of the line shows behind it. */
const AFTER_HEAD = 2;
const MOST_CORNERS = 3;

/** For each side, the axis on which an arrow leaves it, and in which direction. */
const SIDES = [
  { axis: 'x', sign: 1 },
  { axis: 'y', sign: 1 },
  { axis: 'x', sign: -1 },
  { axis: 'y', sign: -1 },
] as const;
type Side = (typeof SIDES)[number];

/** What a path may not do. The first rule that some path can follow is the one that counts. */
const RULES = ['keeps the margins', 'goes around', 'goes through'] as const;
type Rule = (typeof RULES)[number];

/** Lines where a path can turn. The middle comes first, because the first of the same length wins. */
interface Lanes {
  readonly x: readonly number[];
  readonly y: readonly number[];
}

/**
 * From one end to the other, both included. It has the fewest corners, then the shortest length, and
 * then the first sides in the order of `Ports`. `gap` is between a port and its element, and `head`
 * is how long a head of this arrow can be.
 */
export function elbowPath(
  from: RouteEnd,
  to: RouteEnd,
  { gap, head }: { gap: number; head: number },
): readonly Point[] {
  // The order of the sides must not depend on which end is the start.
  if (compareEnds(from, to) <= 0) return findPath(from, to, gap, head);
  return [...findPath(to, from, gap, head)].reverse();
}

function findPath(from: RouteEnd, to: RouteEnd, gap: number, head: number): readonly Point[] {
  const shortest = head + AFTER_HEAD;
  if (isShort(from, to, 2 * shortest)) return simplePath(from.at, to.at);
  const margin = marginBetween(from, to, gap, head);
  const lanes = {
    x: lanesOn('x', from, to, margin, shortest),
    y: lanesOn('y', from, to, margin, shortest),
  };
  for (const rule of RULES)
    for (let corners = 0; corners <= MOST_CORNERS; corners++) {
      const path = shortestWith(
        corners,
        from,
        to,
        lanes,
        (points) => follows(rule, points, from.bounds, to.bounds, margin),
        shortest,
      );
      if (path) return path;
    }
  // Only for numbers so large that adding the margin does not change them.
  return simplePath(from.at, to.at);
}

function shortestWith(
  corners: number,
  from: RouteEnd,
  to: RouteEnd,
  lanes: Lanes,
  isAllowed: (points: readonly Point[]) => boolean,
  shortest: number,
): readonly Point[] | null {
  let best: readonly Point[] | null = null;
  let bestLength = Number.POSITIVE_INFINITY;
  for (const [first, leaving] of SIDES.entries())
    for (const [last, arriving] of SIDES.entries()) {
      // Each corner changes the axis.
      if ((leaving.axis === arriving.axis) !== (corners % 2 === 0)) continue;
      const start = from.ports[first] as Point;
      const end = to.ports[last] as Point;
      for (const points of pathsWith(corners, start, end, leaving, lanes, from.bounds === null)) {
        const second = points[1] as Point;
        const beforeLast = points.at(-2) as Point;
        if (along(leaving, start, second) < shortest - ROUNDING) continue;
        if (along(arriving, points.at(-1) as Point, beforeLast) < shortest - ROUNDING) continue;
        const length = lengthOf(points);
        // The other way around, so that a length that is not a number is never the best.
        if (!(length < bestLength - ROUNDING)) continue;
        if (hasStep(points) || !isAllowed(points)) continue;
        best = points;
        bestLength = length;
      }
    }
  return best;
}

/** Every path with this many corners that leaves on this axis and turns only on the lanes. */
function* pathsWith(
  corners: number,
  start: Point,
  end: Point,
  { axis }: Side,
  lanes: Lanes,
  startsFree: boolean,
): Generator<readonly Point[]> {
  const across = axis === 'x' ? 'y' : 'x';
  /** `along` is on the axis on which the path leaves. */
  const at = (along: number, other: number): Point =>
    axis === 'x' ? { x: along, y: other } : { x: other, y: along };
  switch (corners) {
    case 0:
      if (Math.abs(start[across] - end[across]) > SAME_LINE) return;
      // A free end stays where someone put it.
      if (startsFree) yield [start, at(end[axis], start[across])];
      else yield [at(start[axis], end[across]), end];
      return;
    case 1:
      yield [start, at(end[axis], start[across]), end];
      return;
    case 2:
      for (const lane of lanes[axis])
        yield [start, at(lane, start[across]), at(lane, end[across]), end];
      return;
    default:
      for (const lane of lanes[axis])
        for (const other of lanes[across])
          yield [start, at(lane, start[across]), at(lane, other), at(end[axis], other), end];
  }
}

/** How far a point is in front of a port. Negative is behind it, which is inside of the element. */
const along = ({ axis, sign }: Side, port: Point, point: Point) =>
  (point[axis] - port[axis]) * sign;

/** Of a path whose pieces are all horizontal or vertical. */
function lengthOf(points: readonly Point[]): number {
  let length = 0;
  for (let index = 1; index < points.length; index++) length += pieceLength(points, index);
  return length;
}

function pieceLength(points: readonly Point[], index: number): number {
  const [from, to] = [points[index - 1] as Point, points[index] as Point];
  return Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
}

/** A piece between two corners that is too short to see, or has no length. */
function hasStep(points: readonly Point[]): boolean {
  for (let index = 2; index < points.length - 1; index++)
    if (pieceLength(points, index) <= SAME_LINE) return true;
  return false;
}

/** The first and the last piece may touch the element that they are attached to, and only that one. */
function follows(
  rule: Rule,
  points: readonly Point[],
  from: Bounds | null,
  to: Bounds | null,
  margin: number,
): boolean {
  if (rule === 'goes through') return true;
  const space = rule === 'keeps the margins' ? margin : 0;
  for (let index = 1; index < points.length; index++) {
    const [a, b] = [points[index - 1] as Point, points[index] as Point];
    if (from && index > 1 && crosses(a, b, from, space)) return false;
    if (to && index < points.length - 1 && crosses(a, b, to, space)) return false;
  }
  return true;
}

function crosses(a: Point, b: Point, { minX, minY, maxX, maxY }: Bounds, space: number): boolean {
  const reach = space - ROUNDING;
  return (
    Math.max(a.x, b.x) > minX - reach &&
    Math.min(a.x, b.x) < maxX + reach &&
    Math.max(a.y, b.y) > minY - reach &&
    Math.min(a.y, b.y) < maxY + reach
  );
}

const boundsOf = ({ at, bounds }: RouteEnd): Bounds =>
  bounds ?? { minX: at.x, minY: at.y, maxX: at.x, maxY: at.y };

/** Room for two heads, and less when there is little space between the elements, down to one. */
function marginBetween(from: RouteEnd, to: RouteEnd, gap: number, head: number): number {
  const [a, b] = [boundsOf(from), boundsOf(to)];
  const space = Math.max(a.minX - b.maxX, b.minX - a.maxX, a.minY - b.maxY, b.minY - a.maxY);
  const least = gap + head + AFTER_HEAD;
  // A free end needs room for its head, and has no margin.
  const isShared = from.bounds !== null && to.bounds !== null;
  const share = isShared ? space / 2 : space - head - AFTER_HEAD;
  return Math.max(least, Math.min(gap + 2 * head, share));
}

function lanesOn(
  axis: 'x' | 'y',
  from: RouteEnd,
  to: RouteEnd,
  margin: number,
  shortest: number,
): readonly number[] {
  const sides = ({ bounds, at }: RouteEnd): readonly [number, number] => {
    if (!bounds) return [at[axis], at[axis]];
    return axis === 'x' ? [bounds.minX, bounds.maxX] : [bounds.minY, bounds.maxY];
  };
  const [a, b] = [sides(from), sides(to)];
  const [aSpace, bSpace] = [from, to].map(({ bounds }) => (bounds ? margin : shortest)) as [
    number,
    number,
  ];
  const lanes = [a[0] - aSpace, a[1] + aSpace, b[0] - bSpace, b[1] + bSpace];
  if (a[1] < b[0]) lanes.unshift((a[1] + b[0]) / 2);
  else if (b[1] < a[0]) lanes.unshift((b[1] + a[0]) / 2);
  return lanes;
}

/** Two free ends so close that a path with room for the heads would be a loop. */
function isShort(from: RouteEnd, to: RouteEnd, length: number): boolean {
  if (from.bounds || to.bounds) return false;
  return Math.max(Math.abs(from.at.x - to.at.x), Math.abs(from.at.y - to.at.y)) < length;
}

function simplePath(from: Point, to: Point): readonly Point[] {
  if (Math.abs(from.y - to.y) <= SAME_LINE) return [from, { x: to.x, y: from.y }];
  if (Math.abs(from.x - to.x) <= SAME_LINE) return [from, { x: from.x, y: to.y }];
  return [from, { x: to.x, y: from.y }, to];
}

/** Any order works, as long as it is the same whichever end is the start. */
function compareEnds(a: RouteEnd, b: RouteEnd): number {
  if (a.at.x !== b.at.x) return a.at.x - b.at.x;
  if (a.at.y !== b.at.y) return a.at.y - b.at.y;
  if (!a.bounds || !b.bounds) return Number(!a.bounds) - Number(!b.bounds);
  // One on top of the other. Their ports are different unless they are the same shape.
  for (const [side, port] of a.ports.entries()) {
    const other = b.ports[side] as Point;
    if (port.x !== other.x) return port.x - other.x;
    if (port.y !== other.y) return port.y - other.y;
  }
  return a.bounds.maxX - b.bounds.maxX || a.bounds.maxY - b.bounds.maxY;
}
