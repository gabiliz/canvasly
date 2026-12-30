import type { ArrowElement, BoxElement, CanvasElement } from '@canvasly/shared';
import { arrowNeighbors, boxCenter, isBox, isDiamond } from './elements.ts';
import { type Point, rotatePoint } from './geometry.ts';

/** Space between the arrow and the outline of the element it points at. */
const GAP = 4;

/** Arrows attach to shapes and notes. A freehand stroke has no outline to stop at. */
export function canBind(element: CanvasElement): element is BoxElement {
  return isBox(element) && element.type !== 'freehand';
}

/** Where a line from the element's center towards `target` leaves the element. */
export function outlinePoint(element: BoxElement, target: Point): Point {
  const center = boxCenter(element);
  const local = rotatePoint(target, center, -element.rotation);
  const dx = local.x - center.x;
  const dy = local.y - center.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return center;
  const halfWidth = element.width / 2;
  const halfHeight = element.height / 2;
  let edge: number;
  if (element.type === 'ellipse') edge = 1 / Math.hypot(dx / halfWidth, dy / halfHeight);
  else {
    // How many times the way to the target fits before each side.
    const alongX = dx === 0 ? Number.POSITIVE_INFINITY : halfWidth / Math.abs(dx);
    const alongY = dy === 0 ? Number.POSITIVE_INFINITY : halfHeight / Math.abs(dy);
    edge = isDiamond(element) ? 1 / (1 / alongX + 1 / alongY) : Math.min(alongX, alongY);
  }
  // When the target is inside the element, stop there instead of going past it.
  const along = Math.min(edge + GAP / length, 1);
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
