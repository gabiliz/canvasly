import { type Bounds, distanceToSegment, expandBounds, type Point } from './geometry.ts';

interface BoxElement {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly fill: string;
  readonly stroke: string;
}

export interface RectangleElement extends BoxElement {
  readonly type: 'rectangle';
}

export interface EllipseElement extends BoxElement {
  readonly type: 'ellipse';
}

export interface ArrowElement {
  readonly id: string;
  readonly type: 'arrow';
  readonly start: Point;
  readonly end: Point;
  readonly stroke: string;
}

export type CanvasElement = RectangleElement | EllipseElement | ArrowElement;

export const STROKE_WIDTH = 2;
const ARROW_HEAD_LENGTH = 14;
const ARROW_HEAD_ANGLE = Math.PI / 7;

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

/** Everything the element paints, stroke included, so culling never cuts a visible edge. */
export function elementBounds(element: CanvasElement): Bounds {
  if (element.type !== 'arrow') {
    const { x, y, width, height } = element;
    return expandBounds({ minX: x, minY: y, maxX: x + width, maxY: y + height }, STROKE_WIDTH / 2);
  }
  const { start, end } = element;
  const [left, right] = arrowHead(element);
  return expandBounds(
    {
      minX: Math.min(start.x, end.x, left.x, right.x),
      minY: Math.min(start.y, end.y, left.y, right.y),
      maxX: Math.max(start.x, end.x, left.x, right.x),
      maxY: Math.max(start.y, end.y, left.y, right.y),
    },
    STROKE_WIDTH / 2,
  );
}

/** `tolerance` is in world units and makes thin or small elements easier to point at. */
export function hitsElement(element: CanvasElement, point: Point, tolerance: number): boolean {
  const reach = STROKE_WIDTH / 2 + tolerance;
  switch (element.type) {
    case 'rectangle':
      return (
        point.x >= element.x - reach &&
        point.x <= element.x + element.width + reach &&
        point.y >= element.y - reach &&
        point.y <= element.y + element.height + reach
      );
    case 'ellipse': {
      const radiusX = element.width / 2;
      const radiusY = element.height / 2;
      const dx = (point.x - element.x - radiusX) / (radiusX + reach);
      const dy = (point.y - element.y - radiusY) / (radiusY + reach);
      return dx * dx + dy * dy <= 1;
    }
    case 'arrow': {
      const [left, right] = arrowHead(element);
      return (
        distanceToSegment(point, element.start, element.end) <= reach ||
        distanceToSegment(point, left, element.end) <= reach ||
        distanceToSegment(point, right, element.end) <= reach
      );
    }
  }
}
