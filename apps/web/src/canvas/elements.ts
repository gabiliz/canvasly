import type { ArrowElement, BoxElement, CanvasElement } from '@canvasly/shared';
import {
  type Bounds,
  boundsOfPoints,
  distance,
  distanceToSegment,
  expandBounds,
  type Point,
  rotatePoint,
} from './geometry.ts';

export const STROKE_WIDTH = 2;
const PEN_WIDTH = 5;
export const HIGHLIGHTER_WIDTH = 20;
const ARROW_HEAD_LENGTH = 14;
const ARROW_HEAD_ANGLE = Math.PI / 7;

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
}

/** Of the line or the brush, in world units. Notes and text have no line, but can be outlined. */
export function strokeWidthOf(element: CanvasElement): number {
  switch (element.type) {
    case 'sticky':
    case 'text':
    case 'code':
      return STROKE_WIDTH;
    case 'freehand':
      return element.strokeWidth ?? (isHighlighter(element) ? HIGHLIGHTER_WIDTH : PEN_WIDTH);
    default:
      return element.strokeWidth ?? STROKE_WIDTH;
  }
}

export function isHighlighter(element: CanvasElement): boolean {
  return element.type === 'freehand' && element.brush === 'highlighter';
}

export function isBox(element: CanvasElement): element is BoxElement {
  return element.type !== 'arrow';
}

export function boxCenter(box: Box): Point {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Clockwise from the top left. */
export function boxCorners(box: Box): readonly [Point, Point, Point, Point] {
  const center = boxCenter(box);
  const corner = (x: number, y: number) => rotatePoint({ x, y }, center, box.rotation);
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  return [corner(box.x, box.y), corner(right, box.y), corner(right, bottom), corner(box.x, bottom)];
}

/** Where the middle of a line with this bend is, or with twice the bend, its control point. */
function beside(start: Point, end: Point, bend: number): Point {
  return {
    x: (start.x + end.x) / 2 - (end.y - start.y) * bend,
    y: (start.y + end.y) / 2 + (end.x - start.x) * bend,
  };
}

export function hasPoints({ points }: ArrowElement): boolean {
  return points !== undefined && points.length > 0;
}

/** The control point of an arrow with a bend, or `null` for one that is straight or has points. */
export function arrowControl(arrow: ArrowElement): Point | null {
  const { start, end, bend = 0 } = arrow;
  return bend === 0 || hasPoints(arrow) ? null : beside(start, end, 2 * bend);
}

/** Where the arrow goes when it leaves its start, and where it comes from when it gets to its end. */
export function arrowNeighbors(arrow: ArrowElement): { afterStart: Point; beforeEnd: Point } {
  const { start, end, points = [] } = arrow;
  const control = arrowControl(arrow);
  return {
    afterStart: points[0] ?? control ?? end,
    beforeEnd: points.at(-1) ?? control ?? start,
  };
}

/** A cubic curve, from where the one before it ends. */
export interface Curve {
  readonly from: Point;
  readonly control1: Point;
  readonly control2: Point;
  readonly to: Point;
}

/**
 * Curves that pass through all of the points and have no corners: a Catmull-Rom spline, which is
 * also what Excalidraw draws.
 */
export function curvesThrough(points: readonly Point[]): readonly Curve[] {
  return points.slice(1).map((to, index) => {
    const from = points[index] ?? to;
    const before = points[index - 1] ?? from;
    const after = points[index + 2] ?? to;
    return {
      from,
      control1: { x: from.x + (to.x - before.x) / 6, y: from.y + (to.y - before.y) / 6 },
      control2: { x: to.x - (after.x - from.x) / 6, y: to.y - (after.y - from.y) / 6 },
      to,
    };
  });
}

/** The start, the points and the end. */
export function arrowStops({ start, end, points = [] }: ArrowElement): readonly Point[] {
  return [start, ...points, end];
}

/** The parts of an arrow between its points, each with the place where a new one can be made. */
export function arrowPieces(arrow: ArrowElement): readonly { middle: Point; length: number }[] {
  const { start, end, bend = 0 } = arrow;
  if (!hasPoints(arrow))
    return [{ middle: beside(start, end, bend), length: distance(start, end) }];
  return curvesThrough(arrowStops(arrow)).map((curve) => {
    const middle = pointOnCurve(curve, 0.5);
    return { middle, length: distance(curve.from, middle) + distance(middle, curve.to) };
  });
}

function pointOnCurve({ from, control1, control2, to }: Curve, t: number): Point {
  const at = (axis: 'x' | 'y') =>
    (1 - t) ** 3 * from[axis] +
    3 * t * (1 - t) ** 2 * control1[axis] +
    3 * t ** 2 * (1 - t) * control2[axis] +
    t ** 3 * to[axis];
  return { x: at('x'), y: at('y') };
}

/** The same arrow with every place in it changed. */
export function mapArrow(arrow: ArrowElement, change: (point: Point) => Point): ArrowElement {
  return {
    ...arrow,
    start: change(arrow.start),
    end: change(arrow.end),
    ...(arrow.points && { points: arrow.points.map(change) }),
  };
}

const CURVE_STEPS = 24;

/** The line of an arrow as straight pieces, short enough to look like the curve. */
export function arrowPoints(arrow: ArrowElement): readonly Point[] {
  const { start, end } = arrow;
  if (hasPoints(arrow))
    return [
      start,
      ...curvesThrough(arrowStops(arrow)).flatMap((curve) =>
        Array.from({ length: CURVE_STEPS }, (_, step) =>
          pointOnCurve(curve, (step + 1) / CURVE_STEPS),
        ),
      ),
    ];
  const control = arrowControl(arrow);
  if (!control) return [start, end];
  return Array.from({ length: CURVE_STEPS + 1 }, (_, step) => {
    const t = step / CURVE_STEPS;
    const at = (axis: 'x' | 'y') =>
      (1 - t) ** 2 * start[axis] + 2 * t * (1 - t) * control[axis] + t ** 2 * end[axis];
    return { x: at('x'), y: at('y') };
  });
}

/** The two outer points of the arrow's head. The third one is `end`. */
export function arrowHead(arrow: ArrowElement): readonly [Point, Point] {
  const { start, end } = arrow;
  const { beforeEnd: from } = arrowNeighbors(arrow);
  const angle = Math.atan2(end.y - from.y, end.x - from.x);
  // A thick line would cover a small head.
  const size = ARROW_HEAD_LENGTH + 2 * Math.max(0, strokeWidthOf(arrow) - STROKE_WIDTH);
  const length = Math.min(size, distance(hasPoints(arrow) ? from : start, end));
  const corner = (side: number): Point => ({
    x: end.x - length * Math.cos(angle + side * ARROW_HEAD_ANGLE),
    y: end.y - length * Math.sin(angle + side * ARROW_HEAD_ANGLE),
  });
  return [corner(1), corner(-1)];
}

/** The box around the shape itself, which is what people align and select by. */
export function shapeBounds(element: CanvasElement): Bounds {
  if (element.type === 'arrow') {
    // Dragging measures every arrow on every frame, so the straight ones take the short way.
    if (element.bend || hasPoints(element)) return boundsOfPoints(arrowPoints(element)) as Bounds;
    const { start, end } = element;
    return {
      minX: Math.min(start.x, end.x),
      minY: Math.min(start.y, end.y),
      maxX: Math.max(start.x, end.x),
      maxY: Math.max(start.y, end.y),
    };
  }
  const { x, y, width, height, rotation } = element;
  if (rotation === 0) return { minX: x, minY: y, maxX: x + width, maxY: y + height };
  if (element.type === 'ellipse') {
    const center = boxCenter(element);
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const halfWidth = Math.hypot((width / 2) * cos, (height / 2) * sin);
    const halfHeight = Math.hypot((width / 2) * sin, (height / 2) * cos);
    return {
      minX: center.x - halfWidth,
      minY: center.y - halfHeight,
      maxX: center.x + halfWidth,
      maxY: center.y + halfHeight,
    };
  }
  // Four corners always have bounds.
  return boundsOfPoints(boxCorners(element)) as Bounds;
}

/** Everything the element paints, stroke included, so culling never cuts a visible edge. */
export function elementBounds(element: CanvasElement): Bounds {
  const bounds = shapeBounds(element);
  switch (element.type) {
    case 'arrow': {
      const head = boundsOfPoints(arrowHead(element)) as Bounds;
      return expandBounds(
        {
          minX: Math.min(bounds.minX, head.minX),
          minY: Math.min(bounds.minY, head.minY),
          maxX: Math.max(bounds.maxX, head.maxX),
          maxY: Math.max(bounds.maxY, head.maxY),
        },
        strokeWidthOf(element) / 2,
      );
    }
    case 'freehand':
      return expandBounds(bounds, strokeWidthOf(element));
    default:
      return expandBounds(bounds, strokeWidthOf(element) / 2);
  }
}

/**
 * `tolerance` is in world units and makes thin or small elements easier to point at. A shape without
 * a fill is only its outline, so that what is inside can be reached, unless `solid` asks otherwise.
 */
export function hitsElement(
  element: CanvasElement,
  point: Point,
  tolerance: number,
  solid = false,
): boolean {
  const reach = strokeWidthOf(element) / 2 + tolerance;
  if (element.type === 'arrow') {
    const [left, right] = arrowHead(element);
    return (
      hitsLine(point, arrowPoints(element), reach) ||
      distanceToSegment(point, left, element.end) <= reach ||
      distanceToSegment(point, right, element.end) <= reach
    );
  }
  // Turning the point back is the same as turning the element, and simpler.
  const local = rotatePoint(point, boxCenter(element), -element.rotation);
  switch (element.type) {
    case 'rectangle':
    case 'ellipse':
      return (
        isInside(element, local, reach) &&
        (solid || element.fill !== 'none' || !isInside(element, local, -reach))
      );
    case 'sticky':
    case 'text':
    case 'code':
      return isInside(element, local, reach);
    case 'freehand':
      return hitsLine(local, freehandPoints(element), reach);
  }
}

function hitsLine(point: Point, line: readonly Point[], reach: number): boolean {
  return line.some(
    (current, index) => distanceToSegment(point, line[index - 1] ?? current, current) <= reach,
  );
}

/** Whether a point is in the shape grown by `reach` on every side, before rotating. */
function isInside(element: BoxElement, point: Point, reach: number): boolean {
  const halfWidth = element.width / 2 + reach;
  const halfHeight = element.height / 2 + reach;
  // The shape is so small that taking `reach` from it leaves nothing.
  if (halfWidth < 0 || halfHeight < 0) return false;
  const { x, y } = boxCenter(element);
  const dx = Math.abs(point.x - x);
  const dy = Math.abs(point.y - y);
  if (element.type !== 'ellipse') return dx <= halfWidth && dy <= halfHeight;
  return halfWidth > 0 && halfHeight > 0 && (dx / halfWidth) ** 2 + (dy / halfHeight) ** 2 <= 1;
}

/** The points of a freehand stroke in world units, before rotating. */
export function freehandPoints(
  element: Extract<CanvasElement, { type: 'freehand' }>,
): readonly Point[] {
  return element.points.map((point) => ({
    x: element.x + point.x * element.width,
    y: element.y + point.y * element.height,
  }));
}
