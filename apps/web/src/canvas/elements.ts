import type {
  ArrowElement,
  BoxElement,
  CanvasElement,
  EllipseElement,
  RectangleElement,
} from '@canvasly/shared';
import { elbowPath, freeEnd } from './elbow.ts';
import {
  type Bounds,
  boundsOfPoints,
  clamp,
  distance,
  distanceToSegment,
  expandBounds,
  type Point,
  rotatePoint,
} from './geometry.ts';

/** A box with a name over its top left corner. */
export type FrameElement = Extract<CanvasElement, { type: 'frame' }>;

export const STROKE_WIDTH = 2;
const FRAME_STROKE_WIDTH = 1;
const PEN_WIDTH = 5;
export const HIGHLIGHTER_WIDTH = 20;
const ARROW_HEAD_LENGTH = 14;
const ARROW_HEAD_ANGLE = Math.PI / 7;
/** Of a dot, as a share of the length that another head would have. */
const DOT_RADIUS = 0.35;

export type Head = NonNullable<ArrowElement['endHead']>;
export type ArrowEnd = 'start' | 'end';

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
}

export function isFrame(element: CanvasElement): element is FrameElement {
  return element.type === 'frame';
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
    case 'frame':
      return FRAME_STROKE_WIDTH;
    default:
      return element.strokeWidth ?? STROKE_WIDTH;
  }
}

export function isHighlighter(element: CanvasElement): boolean {
  return element.type === 'freehand' && element.brush === 'highlighter';
}

export function isDiamond(element: CanvasElement): boolean {
  return element.type === 'rectangle' && element.shape === 'diamond';
}

/** Boards from before there was a choice have a head only at the end. */
export function headOf(arrow: ArrowElement, at: ArrowEnd): Head {
  return at === 'start' ? (arrow.startHead ?? 'none') : (arrow.endHead ?? 'arrow');
}

/** An arrow without a head at either end. */
export function isLine(element: CanvasElement): boolean {
  return (
    element.type === 'arrow' &&
    headOf(element, 'start') === 'none' &&
    headOf(element, 'end') === 'none'
  );
}

export function opacityOf(element: CanvasElement): number {
  return element.opacity ?? 1;
}

/** What has an outline, and text in it only when someone wrote it. */
export type ShapeElement = RectangleElement | EllipseElement;

export function isShape(element: CanvasElement): element is ShapeElement {
  return element.type === 'rectangle' || element.type === 'ellipse';
}

/** Text is something more on these. Most have none, and the others are made to have it. */
export function keepsWithoutText(element: CanvasElement): element is ShapeElement | ArrowElement {
  return isShape(element) || element.type === 'arrow';
}

/**
 * What people read on the element, always as a string: `''` when there is nothing, or when this kind
 * of element cannot have text. A frame always has a name to read.
 */
export function textOf(element: CanvasElement): string {
  if (isFrame(element)) return frameName(element);
  return 'text' in element ? (element.text ?? '') : '';
}

/** In one line. */
export function frameName({ name = '' }: FrameElement): string {
  return name.replace(/\s+/g, ' ').trim() || 'Frame';
}

/** What is in the text editor. It differs from `textOf` for a frame without a name. */
export function typedTextOf(element: CanvasElement): string {
  return isFrame(element) ? (element.name ?? '') : textOf(element);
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

/** Clockwise from the top: the middle of each side of the box, before rotating. */
export function diamondCorners({
  x,
  y,
  width,
  height,
}: Box): readonly [Point, Point, Point, Point] {
  const middle = { x: x + width / 2, y: y + height / 2 };
  return [
    { x: middle.x, y },
    { x: x + width, y: middle.y },
    { x: middle.x, y: y + height },
    { x, y: middle.y },
  ];
}

/** Where the middle of a line with this bend is, or with twice the bend, its control point. */
function beside(start: Point, end: Point, bend: number): Point {
  return {
    x: (start.x + end.x) / 2 - (end.y - start.y) * bend,
    y: (start.y + end.y) / 2 + (end.x - start.x) * bend,
  };
}

/** Whether the arrow passes through its points. With right angles they are there and do not count. */
export function hasPoints(arrow: ArrowElement): boolean {
  return !isElbow(arrow) && arrow.points !== undefined && arrow.points.length > 0;
}

/** An arrow with right angles. */
export function isElbow({ route }: ArrowElement): boolean {
  return route === 'elbow';
}

/** Space between an arrow and the outline of the element it is attached to. */
export const ARROW_GAP = 4;

/**
 * The paths of the arrows with right angles, both ends included. They are next to the arrows and not
 * in them, so they cannot reach the document, the clipboard or a file, and a changed copy of an arrow
 * never has the path from before.
 */
const elbows = new WeakMap<ArrowElement, readonly Point[]>();

/** For an arrow that was just resolved, because only then are its elements known. */
export function keepElbow(arrow: ArrowElement, path: readonly Point[]): void {
  elbows.set(arrow, path);
}

/** The start, the corners and the end. An arrow that nobody resolved goes between its own ends. */
export function elbowStops(arrow: ArrowElement): readonly Point[] {
  const known = elbows.get(arrow);
  if (known) return known;
  const path = elbowPath(freeEnd(arrow.start), freeEnd(arrow.end), elbowSizes(arrow));
  elbows.set(arrow, path);
  return path;
}

/** The path is the same with any head, so that choosing another one does not move the arrow. */
export function elbowSizes(arrow: ArrowElement): { gap: number; head: number } {
  return { gap: ARROW_GAP, head: headLength(arrow) };
}

/** The control point of an arrow with a bend, or `null` for one that has none or does not use it. */
export function arrowControl(arrow: ArrowElement): Point | null {
  const { start, end, bend = 0 } = arrow;
  return bend === 0 || isElbow(arrow) || hasPoints(arrow) ? null : beside(start, end, 2 * bend);
}

/** Where the arrow goes when it leaves its start, and where it comes from when it gets to its end. */
export function arrowNeighbors(arrow: ArrowElement): { afterStart: Point; beforeEnd: Point } {
  if (isElbow(arrow)) {
    const stops = elbowStops(arrow);
    return { afterStart: stops[1] ?? arrow.end, beforeEnd: stops.at(-2) ?? arrow.start };
  }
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
  // It decides by itself where it goes.
  if (isElbow(arrow)) return [];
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
  if (isElbow(arrow)) return elbowStops(arrow);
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

/** How long a head can be. A thick line would cover a small one. */
function headLength(arrow: ArrowElement): number {
  return ARROW_HEAD_LENGTH + 2 * Math.max(0, strokeWidthOf(arrow) - STROKE_WIDTH);
}

/** Where a head is, which way it points and how long it is. */
function placeHead(arrow: ArrowElement, at: ArrowEnd): { tip: Point; angle: number; size: number } {
  const isEnd = at === 'end';
  const neighbors = arrowNeighbors(arrow);
  const tip = isEnd ? arrow.end : arrow.start;
  let from = isEnd ? neighbors.beforeEnd : neighbors.afterStart;
  const other = isEnd ? arrow.start : arrow.end;
  const turns = isElbow(arrow) && elbowStops(arrow).length > 2;
  const room = distance(turns || hasPoints(arrow) ? from : other, tip);
  // The one that boards always had can be as long as the arrow. The others leave some of the line.
  const isAlone = headOf(arrow, 'start') === 'none' && headOf(arrow, 'end') === 'arrow';
  // With a corner between them, each head has a piece of its own.
  const size = Math.min(headLength(arrow), isAlone || turns ? room : room / 2);
  const head = headOf(arrow, at);
  if (isFilledHead(head) && (arrowControl(arrow) || hasPoints(arrow))) {
    // Towards where the line goes into it, or the line of a tight curve would come out at a side.
    const curve = allCurves(arrow).at(isEnd ? -1 : 0);
    if (curve) from = pointOnCurve(curve, placeAt(curve, isEnd ? 1 : 0, depthOf(head, size)));
  }
  return { tip, angle: Math.atan2(tip.y - from.y, tip.x - from.x), size };
}

/** How far from the tip the line goes into a filled head. */
const depthOf = (head: Head, size: number) =>
  size * (head === 'dot' ? DOT_RADIUS : Math.cos(ARROW_HEAD_ANGLE));

/** The two outer points of an open head or a triangle. The third one is the end of the arrow. */
export function arrowHead(arrow: ArrowElement, at: ArrowEnd = 'end'): readonly [Point, Point] {
  const { tip, angle, size } = placeHead(arrow, at);
  const corner = (side: number): Point => ({
    x: tip.x - size * Math.cos(angle + side * ARROW_HEAD_ANGLE),
    y: tip.y - size * Math.sin(angle + side * ARROW_HEAD_ANGLE),
  });
  return [corner(1), corner(-1)];
}

/** The ends of a bar, which crosses the end of the arrow. */
export function arrowBar(arrow: ArrowElement, at: ArrowEnd): readonly [Point, Point] {
  const { tip, angle, size } = placeHead(arrow, at);
  const x = (Math.sin(angle) * size) / 2;
  const y = (Math.cos(angle) * size) / 2;
  return [
    { x: tip.x - x, y: tip.y + y },
    { x: tip.x + x, y: tip.y - y },
  ];
}

/** A dot touches the end of the arrow, and does not go past it. */
export function arrowDot(arrow: ArrowElement, at: ArrowEnd): { center: Point; radius: number } {
  const { tip, angle, size } = placeHead(arrow, at);
  const radius = depthOf('dot', size);
  return { center: behind(tip, angle, radius), radius };
}

function behind(tip: Point, angle: number, length: number): Point {
  return { x: tip.x - length * Math.cos(angle), y: tip.y - length * Math.sin(angle) };
}

export function isFilledHead(head: Head): boolean {
  return head === 'triangle' || head === 'dot';
}

export function hasFilledHead(arrow: ArrowElement): boolean {
  return isFilledHead(headOf(arrow, 'start')) || isFilledHead(headOf(arrow, 'end'));
}

export function hasBar(arrow: ArrowElement): boolean {
  return headOf(arrow, 'start') === 'bar' || headOf(arrow, 'end') === 'bar';
}

export function hasOpenHead(arrow: ArrowElement): boolean {
  const isOpen = (head: Head) => head === 'arrow' || head === 'bar';
  return isOpen(headOf(arrow, 'start')) || isOpen(headOf(arrow, 'end'));
}

/** How much shorter the line is because of a head. */
function coveredBy(arrow: ArrowElement, at: ArrowEnd, barGap: number): number {
  const head = headOf(arrow, at);
  if (head === 'bar') return barGap && Math.min(barGap, placeHead(arrow, at).size);
  return isFilledHead(head) ? depthOf(head, placeHead(arrow, at).size) : 0;
}

/**
 * The line of an arrow with a filled head. It stops inside of the head, or a thick line would show
 * on both sides of the tip. The rest of the curve does not move. `barGap` is for lines that may go
 * a bit further than they should.
 */
export function shortenedCurves(arrow: ArrowElement, barGap = 0): readonly Curve[] {
  const curves = [...allCurves(arrow)];
  const [atStart, atEnd] = [coveredBy(arrow, 'start', barGap), coveredBy(arrow, 'end', barGap)];
  const last = curves.pop();
  if (last) curves.push(cutCurve(last, 0, placeAt(last, 1, atEnd)));
  const first = curves.shift();
  if (first) curves.unshift(cutCurve(first, placeAt(first, 0, atStart), 1));
  return curves;
}

/** The same for right angles, where only the first and the last piece get shorter. */
export function shortenedStops(arrow: ArrowElement, barGap = 0): readonly Point[] {
  const stops = [...elbowStops(arrow)];
  const { afterStart, beforeEnd } = arrowNeighbors(arrow);
  const cut = (at: ArrowEnd, towards: Point): Point => {
    const { tip, angle } = placeHead(arrow, at);
    const length = coveredBy(arrow, at, barGap);
    return length === 0 ? tip : closer(tip, towards, behind(tip, angle, length));
  };
  stops[0] = cut('start', afterStart);
  stops[stops.length - 1] = cut('end', beforeEnd);
  return stops;
}

/** Rounding must not turn a piece, so it stays on its line. */
const closer = (tip: Point, towards: Point, point: Point): Point =>
  tip.x === towards.x ? { x: tip.x, y: point.y } : { x: point.x, y: tip.y };

/** The part of the first or the last piece that a head needs, where the line cannot turn. */
export function headRoom(arrow: ArrowElement, at: ArrowEnd): number {
  return headOf(arrow, at) === 'none' ? 0 : placeHead(arrow, at).size;
}

function allCurves(arrow: ArrowElement): readonly Curve[] {
  if (hasPoints(arrow)) return curvesThrough(arrowStops(arrow));
  const { start, end } = arrow;
  const control = arrowControl(arrow) ?? beside(start, end, 0);
  // The same curve with one control point more.
  const towards = ({ x, y }: Point): Point => ({
    x: x + ((control.x - x) * 2) / 3,
    y: y + ((control.y - y) * 2) / 3,
  });
  return [{ from: start, control1: towards(start), control2: towards(end), to: end }];
}

/** How far along a curve, from 0 to 1, it is at this distance from its start (0) or its end (1). */
function placeAt(curve: Curve, side: 0 | 1, length: number): number {
  if (length === 0) return side;
  const tip = side === 0 ? curve.from : curve.to;
  let near: number = side;
  let far = 1 - side;
  for (let step = 0; step < 30; step++) {
    const middle = (near + far) / 2;
    if (distance(pointOnCurve(curve, middle), tip) < length) near = middle;
    else far = middle;
  }
  return near;
}

/** The part of a curve between two places on it. */
function cutCurve(curve: Curve, first: number, last: number): Curve {
  if (first === 0 && last === 1) return curve;
  const { from, control1, control2, to } = curve;
  const mix = (a: Point, b: Point, share: number): Point => ({
    x: a.x + (b.x - a.x) * share,
    y: a.y + (b.y - a.y) * share,
  });
  // De Casteljau's algorithm, with a place of its own for each of its three steps.
  const at = (one: number, two: number, three: number) => {
    const [a, b, c] = [
      mix(from, control1, one),
      mix(control1, control2, one),
      mix(control2, to, one),
    ];
    return mix(mix(a, b, two), mix(b, c, two), three);
  };
  return {
    from: at(first, first, first),
    control1: at(first, first, last),
    control2: at(first, last, last),
    to: at(last, last, last),
  };
}

/** The box around the shape itself, which is what people align and select by. */
export function shapeBounds(element: CanvasElement): Bounds {
  if (element.type === 'arrow') {
    // Dragging measures every arrow on every frame, so the straight ones take the short way.
    if (isElbow(element) || element.bend || hasPoints(element))
      return boundsOfPoints(arrowPoints(element)) as Bounds;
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
  if (isDiamond(element)) {
    const center = boxCenter(element);
    const cos = Math.abs(Math.cos(rotation));
    const sin = Math.abs(Math.sin(rotation));
    const halfWidth = Math.max(width * cos, height * sin) / 2;
    const halfHeight = Math.max(width * sin, height * cos) / 2;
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

/** Of the name of a frame, in world units. */
export const FRAME_NAME_SIZE = 16;
/** From the top of a frame to the top of its name, which is above it. */
export const FRAME_NAME_HEIGHT = 24;
/** The schema refuses a longer one. */
export const MAX_NAME_LENGTH = 200;

/**
 * Everything the element paints, stroke included, so culling never cuts a visible edge. The name of a
 * frame is never wider than the frame, so this needs no font.
 */
export function elementBounds(element: CanvasElement): Bounds {
  const bounds = shapeBounds(element);
  switch (element.type) {
    case 'arrow':
      return expandBounds(
        withHead(withHead(bounds, element, 'end'), element, 'start'),
        strokeWidthOf(element) / 2,
      );
    case 'freehand':
      return expandBounds(bounds, strokeWidthOf(element));
    case 'frame':
      return expandBounds(
        { ...bounds, minY: bounds.minY - FRAME_NAME_HEIGHT },
        strokeWidthOf(element) / 2,
      );
    default:
      return expandBounds(bounds, strokeWidthOf(element) / 2);
  }
}

/** The bounds with a head of the arrow in them. */
function withHead(bounds: Bounds, arrow: ArrowElement, at: ArrowEnd): Bounds {
  const kind = headOf(arrow, at);
  if (kind === 'none') return bounds;
  let head: Bounds;
  if (kind === 'dot') {
    const { center, radius } = arrowDot(arrow, at);
    head = expandBounds({ minX: center.x, minY: center.y, maxX: center.x, maxY: center.y }, radius);
  } else {
    head = boundsOfPoints(kind === 'bar' ? arrowBar(arrow, at) : arrowHead(arrow, at)) as Bounds;
  }
  return {
    minX: Math.min(bounds.minX, head.minX),
    minY: Math.min(bounds.minY, head.minY),
    maxX: Math.max(bounds.maxX, head.maxX),
    maxY: Math.max(bounds.maxY, head.maxY),
  };
}

/**
 * `tolerance` is in world units and makes thin or small elements easier to point at. A shape without
 * a fill is only its outline, so that what is inside can be reached, unless `solid` asks otherwise.
 * A frame is only its outline in any case, and the scene knows where its name is.
 */
export function hitsElement(
  element: CanvasElement,
  point: Point,
  tolerance: number,
  solid = false,
): boolean {
  const reach = strokeWidthOf(element) / 2 + tolerance;
  if (element.type === 'arrow')
    return (
      hitsLine(point, arrowPoints(element), reach) ||
      hitsHead(element, 'end', point, reach) ||
      hitsHead(element, 'start', point, reach)
    );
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
    case 'frame':
      return isInside(element, local, reach) && !isInside(element, local, -reach);
    case 'freehand':
      return hitsLine(local, freehandPoints(element), reach);
  }
}

function hitsHead(arrow: ArrowElement, at: ArrowEnd, point: Point, reach: number): boolean {
  switch (headOf(arrow, at)) {
    case 'none':
      return false;
    case 'dot': {
      const { center, radius } = arrowDot(arrow, at);
      return distance(center, point) <= radius + reach;
    }
    case 'bar':
      return distanceToSegment(point, ...arrowBar(arrow, at)) <= reach;
    case 'arrow': {
      const [left, right] = arrowHead(arrow, at);
      return (
        distanceToSegment(point, left, arrow[at]) <= reach ||
        distanceToSegment(point, right, arrow[at]) <= reach
      );
    }
    case 'triangle': {
      // From the side, where the triangle gets wider the further the point is from the tip.
      const { tip, angle, size } = placeHead(arrow, at);
      const { x, y } = rotatePoint(point, tip, -angle);
      const back = tip.x - x;
      const length = depthOf('triangle', size);
      const halfWidth = clamp(back, 0, length) * Math.tan(ARROW_HEAD_ANGLE);
      return back >= -reach && back <= length + reach && Math.abs(y - tip.y) <= halfWidth + reach;
    }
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
  if (isDiamond(element))
    return (
      // The first two are for the tips, which are round and do not go as far as the sides would.
      dx <= halfWidth &&
      dy <= halfHeight &&
      dx * element.height + dy * element.width <=
        (element.width * element.height) / 2 + reach * Math.hypot(element.width, element.height)
    );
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
