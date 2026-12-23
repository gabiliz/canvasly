import type { ArrowElement, BoxElement, CanvasElement } from '@canvasly/shared';
import {
  type Bounds,
  boundsOfPoints,
  distanceToSegment,
  expandBounds,
  type Point,
  rotatePoint,
} from './geometry.ts';

export const STROKE_WIDTH = 2;
export const FREEHAND_WIDTH = 5;
const ARROW_HEAD_LENGTH = 14;
const ARROW_HEAD_ANGLE = Math.PI / 7;

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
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

/** The two outer points of the arrow's head. The third one is `end`. */
export function arrowHead({ start, end }: ArrowElement): readonly [Point, Point] {
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  const length = Math.min(ARROW_HEAD_LENGTH, Math.hypot(end.x - start.x, end.y - start.y));
  const corner = (side: number): Point => ({
    x: end.x - length * Math.cos(angle + side * ARROW_HEAD_ANGLE),
    y: end.y - length * Math.sin(angle + side * ARROW_HEAD_ANGLE),
  });
  return [corner(1), corner(-1)];
}

/** The box around the shape itself, which is what people align and select by. */
export function shapeBounds(element: CanvasElement): Bounds {
  if (element.type === 'arrow') {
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
        STROKE_WIDTH / 2,
      );
    }
    case 'freehand':
      return expandBounds(bounds, FREEHAND_WIDTH);
    default:
      return expandBounds(bounds, STROKE_WIDTH / 2);
  }
}

/** `tolerance` is in world units and makes thin or small elements easier to point at. */
export function hitsElement(element: CanvasElement, point: Point, tolerance: number): boolean {
  const reach = STROKE_WIDTH / 2 + tolerance;
  if (element.type === 'arrow') {
    const [left, right] = arrowHead(element);
    return (
      distanceToSegment(point, element.start, element.end) <= reach ||
      distanceToSegment(point, left, element.end) <= reach ||
      distanceToSegment(point, right, element.end) <= reach
    );
  }
  // Turning the point back is the same as turning the element, and simpler.
  const local = rotatePoint(point, boxCenter(element), -element.rotation);
  switch (element.type) {
    case 'rectangle':
    case 'sticky':
    case 'text':
      return (
        local.x >= element.x - reach &&
        local.x <= element.x + element.width + reach &&
        local.y >= element.y - reach &&
        local.y <= element.y + element.height + reach
      );
    case 'ellipse': {
      const radiusX = element.width / 2;
      const radiusY = element.height / 2;
      const dx = (local.x - element.x - radiusX) / (radiusX + reach);
      const dy = (local.y - element.y - radiusY) / (radiusY + reach);
      return dx * dx + dy * dy <= 1;
    }
    case 'freehand': {
      const points = freehandPoints(element);
      return points.some(
        (current, index) =>
          distanceToSegment(local, points[index - 1] ?? current, current) <=
          FREEHAND_WIDTH / 2 + tolerance,
      );
    }
  }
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
