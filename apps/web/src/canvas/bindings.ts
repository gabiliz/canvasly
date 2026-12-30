import type { ArrowElement, BoxElement, CanvasElement } from '@canvasly/shared';
import { elbowPath, freeEnd, type RouteEnd } from './elbow.ts';
import {
  ARROW_GAP,
  arrowNeighbors,
  boxCenter,
  elbowSizes,
  isBox,
  isDiamond,
  isElbow,
  isFrame,
  keepElbow,
  shapeBounds,
} from './elements.ts';
import { type Point, rotatePoint } from './geometry.ts';

/**
 * Too small to see. Without a width, an ellipse has no outline to find, and the smallest rounding
 * decides where the outline of something flat and turned is.
 */
const LEAST_SIZE = 1e-6;

/**
 * Arrows attach to shapes and notes. A freehand stroke has no outline to stop at, and a frame would
 * catch every arrow that is drawn in it.
 */
export function canBind(element: CanvasElement): element is BoxElement {
  return isBox(element) && element.type !== 'freehand' && !isFrame(element);
}

/** What the ends of an arrow are attached to, without what is gone. Nothing for other elements. */
export function attachedTo(
  element: CanvasElement,
  get: (id: string) => CanvasElement | undefined,
): BoxElement[] {
  if (element.type !== 'arrow') return [];
  return [element.startBinding, element.endBinding].flatMap((id) => {
    const target = id === null ? undefined : get(id);
    return target && canBind(target) ? [target] : [];
  });
}

/** Where a line from the element's center towards `target` leaves the element. */
export function outlinePoint(element: BoxElement, target: Point): Point {
  const center = boxCenter(element);
  const local = rotatePoint(target, center, -element.rotation);
  const dx = local.x - center.x;
  const dy = local.y - center.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return center;
  const halfWidth = Math.max(element.width, LEAST_SIZE) / 2;
  const halfHeight = Math.max(element.height, LEAST_SIZE) / 2;
  let edge: number;
  if (element.type === 'ellipse') edge = 1 / Math.hypot(dx / halfWidth, dy / halfHeight);
  else {
    // How many times the way to the target fits before each side.
    const alongX = dx === 0 ? Number.POSITIVE_INFINITY : halfWidth / Math.abs(dx);
    const alongY = dy === 0 ? Number.POSITIVE_INFINITY : halfHeight / Math.abs(dy);
    edge = isDiamond(element) ? 1 / (1 / alongX + 1 / alongY) : Math.min(alongX, alongY);
  }
  // When the target is inside the element, stop there instead of going past it.
  const along = Math.min(edge + ARROW_GAP / length, 1);
  return rotatePoint(
    { x: center.x + dx * along, y: center.y + dy * along },
    center,
    element.rotation,
  );
}

/**
 * Puts the attached ends on the outline of their elements. The document stores only the attachment,
 * so moving an element never has to write to its arrows.
 */
export function resolveArrow(
  arrow: ArrowElement,
  get: (id: string) => CanvasElement | undefined,
): ArrowElement {
  const bound = (id: string | null) => {
    const element = id === null ? undefined : get(id);
    return element && canBind(element) ? element : null;
  };
  const from = bound(arrow.startBinding);
  const to = bound(arrow.endBinding);
  if (isElbow(arrow)) return resolveElbow(arrow, from, to);
  if (!from && !to) return arrow;
  const start = from ? boxCenter(from) : arrow.start;
  const end = to ? boxCenter(to) : arrow.end;
  // A curve does not leave towards the other end.
  const { afterStart, beforeEnd } = arrowNeighbors({ ...arrow, start, end });
  return {
    ...arrow,
    start: from ? outlinePoint(from, afterStart) : start,
    end: to ? outlinePoint(to, beforeEnd) : end,
  };
}

/** Many arrows can be attached to the same element, which is another object once it changes. */
const attachedEnds = new WeakMap<BoxElement, RouteEnd>();

function attachedEnd(element: BoxElement): RouteEnd {
  const known = attachedEnds.get(element);
  if (known) return known;
  const at = boxCenter(element);
  // Outside of the element in every direction, also when it is turned.
  const far = element.width + element.height + 2 * ARROW_GAP;
  // Turning there and back leaves some rounding, and the pieces have to be straight.
  const beside = (sign: number) => ({
    x: outlinePoint(element, { x: at.x + sign * far, y: at.y }).x,
    y: at.y,
  });
  const over = (sign: number) => ({
    x: at.x,
    y: outlinePoint(element, { x: at.x, y: at.y + sign * far }).y,
  });
  const end: RouteEnd = {
    at,
    bounds: shapeBounds(element),
    ports: [beside(1), over(1), beside(-1), over(-1)],
  };
  attachedEnds.set(element, end);
  return end;
}

/** Right angles go around both elements, so the path is worked out here and kept with the arrow. */
function resolveElbow(
  arrow: ArrowElement,
  from: BoxElement | null,
  to: BoxElement | null,
): ArrowElement {
  const path = elbowPath(
    from ? attachedEnd(from) : freeEnd(arrow.start),
    to ? attachedEnd(to) : freeEnd(arrow.end),
    elbowSizes(arrow),
  );
  const resolved = { ...arrow, start: path[0] ?? arrow.start, end: path.at(-1) ?? arrow.end };
  keepElbow(resolved, path);
  return resolved;
}

/** Detaches the ends whose element is not in `kept`. The arrow must have its ends resolved. */
export function releaseBindings<T extends CanvasElement>(
  element: T,
  kept: { has(id: string): boolean },
): T {
  if (element.type !== 'arrow') return element;
  const keep = (id: string | null) => (id !== null && kept.has(id) ? id : null);
  return {
    ...element,
    startBinding: keep(element.startBinding),
    endBinding: keep(element.endBinding),
  };
}
