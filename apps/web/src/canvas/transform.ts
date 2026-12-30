import type { CanvasElement, CodeElement, TextElement } from '@canvasly/shared';
import { type Box, boxCenter, isBox, mapArrow, shapeBounds } from './elements.ts';
import { type Point, rotatePoint, unionBounds } from './geometry.ts';

/** Which sides a handle moves: -1 is left or top, 1 is right or bottom, 0 is neither. */
export const RESIZE_HANDLES = {
  nw: { x: -1, y: -1 },
  n: { x: 0, y: -1 },
  ne: { x: 1, y: -1 },
  e: { x: 1, y: 0 },
  se: { x: 1, y: 1 },
  s: { x: 0, y: 1 },
  sw: { x: -1, y: 1 },
  w: { x: -1, y: 0 },
} as const;

export type ResizeHandle = keyof typeof RESIZE_HANDLES;

const MIN_SIZE = 8;

/** The box that the handles sit on. One element keeps its rotation; several get a straight box. */
export function selectionFrame(elements: readonly CanvasElement[]): Box | null {
  const [first] = elements;
  if (elements.length === 1 && first && isBox(first)) {
    const { x, y, width, height, rotation } = first;
    return { x, y, width, height, rotation };
  }
  const bounds = unionBounds(elements.map(shapeBounds));
  return (
    bounds && {
      x: bounds.minX,
      y: bounds.minY,
      width: bounds.maxX - bounds.minX,
      height: bounds.maxY - bounds.minY,
      rotation: 0,
    }
  );
}

/** Text and code have no free width, and stretching a rotated box would turn it into a parallelogram. */
export function keepsAspect(elements: readonly CanvasElement[]): boolean {
  return elements.some(
    (element) =>
      scalesText(element) || (elements.length > 1 && isBox(element) && element.rotation !== 0),
  );
}

export function translate(element: CanvasElement, dx: number, dy: number): CanvasElement {
  if (isBox(element)) return { ...element, x: element.x + dx, y: element.y + dy };
  return mapArrow(element, ({ x, y }) => ({ x: x + dx, y: y + dy }));
}

/** Text and code are as big as their box. A note can have a size of its own, and wraps its text. */
function scalesText(element: CanvasElement): element is TextElement | CodeElement {
  return element.type === 'text' || element.type === 'code';
}

export function rotateAbout(element: CanvasElement, pivot: Point, angle: number): CanvasElement {
  if (!isBox(element)) return mapArrow(element, (point) => rotatePoint(point, pivot, angle));
  const center = rotatePoint(boxCenter(element), pivot, angle);
  return {
    ...element,
    x: center.x - element.width / 2,
    y: center.y - element.height / 2,
    rotation: normalizeAngle(element.rotation + angle),
  };
}

/** Drags one handle of `frame` by a world distance. The opposite side stays in place. */
export function resize(
  elements: readonly CanvasElement[],
  frame: Box,
  handle: ResizeHandle,
  delta: Point,
  lockAspect: boolean,
): CanvasElement[] {
  const side = RESIZE_HANDLES[handle];
  // Measured along the frame's own sides, which may be rotated.
  const local = rotatePoint(delta, { x: 0, y: 0 }, -frame.rotation);
  let scaleX = scaleSide(frame.width, side.x * local.x);
  let scaleY = scaleSide(frame.height, side.y * local.y);
  if (lockAspect || keepsAspect(elements)) {
    const scale = side.x === 0 ? scaleY : side.y === 0 ? scaleX : Math.max(scaleX, scaleY);
    scaleX = scale;
    scaleY = scale;
  }

  const center = boxCenter(frame);
  const anchor = rotatePoint(
    { x: center.x - (side.x * frame.width) / 2, y: center.y - (side.y * frame.height) / 2 },
    center,
    frame.rotation,
  );
  const scalePoint = (point: Point): Point => {
    const straight = rotatePoint(point, anchor, -frame.rotation);
    const scaled = {
      x: anchor.x + (straight.x - anchor.x) * scaleX,
      y: anchor.y + (straight.y - anchor.y) * scaleY,
    };
    return rotatePoint(scaled, anchor, frame.rotation);
  };
  return elements.map((element) => {
    if (!isBox(element)) return mapArrow(element, scalePoint);
    const middle = scalePoint(boxCenter(element));
    const width = element.width * scaleX;
    const height = element.height * scaleY;
    const box = { x: middle.x - width / 2, y: middle.y - height / 2, width, height };
    return scalesText(element)
      ? { ...element, ...box, fontSize: element.fontSize * scaleX }
      : { ...element, ...box };
  });
}

function scaleSide(length: number, growth: number): number {
  // A straight horizontal or vertical line has no thickness to scale.
  if (length === 0) return 1;
  return Math.max(length + growth, Math.min(MIN_SIZE, length)) / length;
}

/** Between -180° and 180°. */
function normalizeAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}
