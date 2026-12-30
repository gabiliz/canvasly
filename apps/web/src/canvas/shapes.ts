/** The lines of each element, for the canvas and for SVG files. */
import type {
  ArrowElement,
  BoardSettings,
  CanvasElement,
  FreehandElement,
  RectangleElement,
} from '@canvasly/shared';
import { getStroke } from 'perfect-freehand';
import {
  type ArrowEnd,
  arrowBar,
  arrowControl,
  arrowDot,
  arrowHead,
  arrowPoints,
  arrowStops,
  type Box,
  type Curve,
  curvesThrough,
  diamondCorners,
  freehandPoints,
  hasBar,
  hasFilledHead,
  hasPoints,
  headOf,
  headRoom,
  isDiamond,
  isElbow,
  isFilledHead,
  isHighlighter,
  shortenedCurves,
  shortenedStops,
  strokeWidthOf,
} from './elements.ts';
import { distance, type Point } from './geometry.ts';

/** What a shape is traced on: a canvas, or the path of an SVG file. */
export type PathSink = Pick<
  CanvasPath,
  'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'bezierCurveTo' | 'rect' | 'ellipse' | 'closePath'
>;

/** How the board draws its shapes, whatever their colors. */
export interface Look {
  /** As if drawn by hand. */
  readonly sketch: boolean;
  /** Of the corners, in world units. */
  readonly radius: number;
  /** Code starts close to the corners, so they cannot be very round. */
  readonly codeRadius: number;
}

const RADII = { square: 0, soft: 12, round: 32 } as const;

export const lookOf = ({ lines, corners }: BoardSettings): Look => ({
  sketch: lines === 'sketch',
  radius: corners ? RADII[corners] : 0,
  // Boards had this one before there was a choice.
  codeRadius: corners ? Math.min(RADII[corners], 16) : 6,
});

/** The outline of a shape or a note, or the line and the heads of an arrow, before rotating. */
export function tracePath(path: PathSink, element: CanvasElement, look: Look): void {
  const { radius, codeRadius } = look;
  switch (element.type) {
    case 'ellipse': {
      const radiusX = element.width / 2;
      const radiusY = element.height / 2;
      path.ellipse(element.x + radiusX, element.y + radiusY, radiusX, radiusY, 0, 0, 2 * Math.PI);
      break;
    }
    case 'arrow':
      traceArrowLine(path, element, look);
      traceOpenHeads(path, element);
      traceFilledHeads(path, element);
      break;
    case 'rectangle':
      if (isDiamond(element)) traceDiamond(path, element, radius);
      else traceBox(path, element, radius);
      break;
    case 'sticky':
      traceBox(path, element, radius);
      break;
    case 'code':
      traceBox(path, element, codeRadius);
      break;
    // Also a frame, which is straight and has square corners in every look.
    default:
      traceBox(path, element, 0);
  }
}

function traceBox(path: PathSink, box: Box, radius: number): void {
  const { x, y, width, height } = box;
  const r = cornerOf(box, radius);
  if (r === 0) {
    path.rect(x, y, width, height);
    return;
  }
  const right = x + width;
  const bottom = y + height;
  path.moveTo(x + r, y);
  path.lineTo(right - r, y);
  path.quadraticCurveTo(right, y, right, y + r);
  path.lineTo(right, bottom - r);
  path.quadraticCurveTo(right, bottom, right - r, bottom);
  path.lineTo(x + r, bottom);
  path.quadraticCurveTo(x, bottom, x, bottom - r);
  path.lineTo(x, y + r);
  path.quadraticCurveTo(x, y, x + r, y);
  path.closePath();
}

function traceDiamond(path: PathSink, box: Box, radius: number): void {
  const sides = diamondSides(box, radius);
  const { x, y } = sides[0].from;
  path.moveTo(x, y);
  sides.forEach(({ to, corner }, index) => {
    path.lineTo(to.x, to.y);
    const next = (sides[index + 1] ?? sides[0]).from;
    if (radius > 0) path.quadraticCurveTo(corner.x, corner.y, next.x, next.y);
  });
  path.closePath();
}

/** A straight side, and the corner between it and the next one. */
interface Side {
  readonly from: Point;
  readonly to: Point;
  readonly corner: Point;
}

/** Of each side, that a round corner of a diamond can take. */
const DIAMOND_CORNER = 0.12;

/**
 * Clockwise from the top. The corners take less than the ones of a box, or the straight sides would
 * be too short to look like a diamond.
 */
function diamondSides(box: Box, radius: number): readonly [Side, Side, Side, Side] {
  const [top, right, bottom, left] = diamondCorners(box);
  const length = Math.hypot(box.width, box.height) / 2;
  const share = length === 0 ? 0 : Math.min(radius / 2 / length, DIAMOND_CORNER);
  const side = (from: Point, corner: Point): Side => ({
    from: between(from, corner, share),
    to: between(corner, from, share),
    corner,
  });
  return [side(top, right), side(right, bottom), side(bottom, left), side(left, top)];
}

const between = (from: Point, to: Point, share: number): Point => ({
  x: from.x + (to.x - from.x) * share,
  y: from.y + (to.y - from.y) * share,
});

const cornerOf = ({ width, height }: Box, radius: number) =>
  Math.min(radius, width / 2, height / 2);

export function traceArrowLine(
  path: PathSink,
  arrow: ArrowElement,
  { radius }: Look = SQUARE_LOOK,
): void {
  const { start, end } = arrow;
  if (isElbow(arrow)) {
    traceElbow(path, elbowSides(arrow, radius));
    return;
  }
  if (hasFilledHead(arrow) || hasPoints(arrow)) {
    traceCurves(
      path,
      hasFilledHead(arrow) ? shortenedCurves(arrow) : curvesThrough(arrowStops(arrow)),
    );
    return;
  }
  const control = arrowControl(arrow);
  path.moveTo(start.x, start.y);
  if (control) path.quadraticCurveTo(control.x, control.y, end.x, end.y);
  else path.lineTo(end.x, end.y);
}

const SQUARE_LOOK: Look = { sketch: false, radius: 0, codeRadius: 0 };

/**
 * Rounder than this, a corner would be too far from where the path turns, which is what people click
 * on and what shows when the arrow is selected.
 */
const ELBOW_RADIUS = 16;

/**
 * The straight parts of an arrow with right angles. A corner takes up to half of the pieces next to
 * it, and nothing of what a head needs.
 */
function elbowSides(arrow: ArrowElement, radius: number, barGap = 0): readonly Side[] {
  const stops = arrowPoints(arrow);
  const drawn = shortenedStops(arrow, barGap);
  const last = stops.length - 1;
  /** Of the piece that ends at this stop. */
  const roomIn = (index: number) => {
    const length = distance(stops[index - 1] as Point, stops[index] as Point);
    const heads =
      (index === 1 ? headRoom(arrow, 'start') : 0) + (index === last ? headRoom(arrow, 'end') : 0);
    return Math.max(0, Math.min(length / 2, length - heads));
  };
  const cornerAt = (index: number) =>
    index === 0 || index === last
      ? 0
      : Math.min(radius, ELBOW_RADIUS, roomIn(index), roomIn(index + 1));
  return drawn.slice(1).map((corner, index) => {
    const from = drawn[index] as Point;
    const length = distance(from, corner);
    const [before, after] = [cornerAt(index), cornerAt(index + 1)];
    return {
      from: before === 0 ? from : between(from, corner, before / length),
      to: after === 0 ? corner : between(corner, from, after / length),
      corner,
    };
  });
}

function traceElbow(path: PathSink, sides: readonly Side[]): void {
  sides.forEach(({ from, to }, index) => {
    const corner = sides[index - 1]?.corner;
    if (!corner) path.moveTo(from.x, from.y);
    else if (!isSamePoint(corner, from)) path.quadraticCurveTo(corner.x, corner.y, from.x, from.y);
    path.lineTo(to.x, to.y);
  });
}

const isSamePoint = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

function traceCurves(path: PathSink, curves: readonly Curve[]): void {
  curves.forEach(({ from, control1, control2, to }, index) => {
    if (index === 0) path.moveTo(from.x, from.y);
    path.bezierCurveTo(control1.x, control1.y, control2.x, control2.y, to.x, to.y);
  });
}

const ENDS: readonly ArrowEnd[] = ['end', 'start'];

/** The heads that are lines, to stroke. */
export function traceOpenHeads(path: PathSink, arrow: ArrowElement): void {
  traceOpenHead(path, arrow, 'end');
  traceOpenHead(path, arrow, 'start');
}

function traceOpenHead(path: PathSink, arrow: ArrowElement, at: ArrowEnd): void {
  const head = headOf(arrow, at);
  if (head === 'arrow') {
    const tip = arrow[at];
    const [left, right] = arrowHead(arrow, at);
    path.moveTo(left.x, left.y);
    path.lineTo(tip.x, tip.y);
    path.lineTo(right.x, right.y);
  } else if (head === 'bar') {
    const [from, to] = arrowBar(arrow, at);
    path.moveTo(from.x, from.y);
    path.lineTo(to.x, to.y);
  }
}

/** The other heads, to fill. */
export function traceFilledHeads(path: PathSink, arrow: ArrowElement): void {
  for (const at of ENDS) {
    const head = headOf(arrow, at);
    if (head === 'triangle') {
      const [left, right] = arrowHead(arrow, at);
      tracePolygon(path, [left, arrow[at], right]);
    } else if (head === 'dot') {
      const { center, radius } = arrowDot(arrow, at);
      // A canvas would draw a line from where the path was.
      path.moveTo(center.x + radius, center.y);
      path.ellipse(center.x, center.y, radius, radius, 0, 0, 2 * Math.PI);
    }
  }
}

function tracePolygon(path: PathSink, points: readonly Point[]): void {
  points.forEach(({ x, y }, index) => {
    if (index === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  });
  path.closePath();
}

/** The outline of a brush stroke, to fill. */
export function traceFreehand(path: PathSink, element: FreehandElement): void {
  const outline = getStroke(
    freehandPoints(element).map(({ x, y }) => [x, y]),
    {
      size: strokeWidthOf(element),
      thinning: isHighlighter(element) ? 0 : 0.5,
      smoothing: 0.5,
      streamline: 0.4,
    },
  );
  outline.forEach(([x = 0, y = 0], index) => {
    if (index === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  });
  path.closePath();
}

// Drawn by hand

/** How far a hand misses, in world units. Less on something small, which would lose its shape. */
const MISS = 2.2;
const ELLIPSE_POINTS = 9;

export type SketchedElement = Extract<CanvasElement, { type: 'rectangle' | 'ellipse' | 'arrow' }>;

/**
 * The lines of a shape as someone would draw them: a bit off, and twice. The misses come from the id
 * of the element, so everyone sees the same and nothing shakes while it moves. With dashes there is
 * only one line, because two would fill each other's gaps.
 */
export function traceSketch(path: PathSink, element: SketchedElement, { radius }: Look): void {
  const random = randomFrom(element.id);
  const passes = (element.dash ?? 'solid') === 'solid' ? 2 : 1;
  for (let pass = 0; pass < passes; pass++) {
    switch (element.type) {
      case 'rectangle':
        sketchSides(path, element, sidesOf(element, radius), random);
        break;
      case 'ellipse':
        sketchEllipse(path, element, random);
        break;
      case 'arrow':
        sketchArrow(path, element, radius, random);
        break;
    }
  }
}

/** Each head has misses of its own, so changing one does not draw the other again. */
const headRandom = ({ id }: ArrowElement, at: ArrowEnd) =>
  randomFrom(at === 'end' ? `${id}-head` : `${id}-start-head`);

/** On their own, because the line can have dashes. */
export function traceSketchedOpenHeads(path: PathSink, arrow: ArrowElement): void {
  for (const at of ENDS) {
    const head = headOf(arrow, at);
    if (head === 'none' || isFilledHead(head)) continue;
    const random = headRandom(arrow, at);
    if (head === 'bar') sketchLine(path, ...arrowBar(arrow, at), random);
    else for (const corner of arrowHead(arrow, at)) sketchLine(path, corner, arrow[at], random);
  }
}

export function traceSketchedFilledHeads(path: PathSink, arrow: ArrowElement): void {
  for (const at of ENDS) {
    const head = headOf(arrow, at);
    if (!isFilledHead(head)) continue;
    const random = headRandom(arrow, at);
    if (head === 'triangle') {
      const [left, right] = arrowHead(arrow, at);
      const miss = missFor(distance(left, right));
      tracePolygon(
        path,
        [left, arrow[at], right].map((corner) => near(corner, miss, random)),
      );
    } else {
      const { center, radius } = arrowDot(arrow, at);
      const box = { x: center.x - radius, y: center.y - radius, width: 2 * radius };
      sketchEllipse(path, { ...box, height: 2 * radius, rotation: 0 }, random);
    }
  }
}

type Random = () => number;

/** From -1 to 1. */
const either = (random: Random) => random() * 2 - 1;

function near({ x, y }: Point, miss: number, random: Random): Point {
  return { x: x + either(random) * miss, y: y + either(random) * miss };
}

const missFor = (length: number) => Math.min(MISS, length / 15);

/** A slightly bent line, whose ends are not exactly where they should be. */
function sketchLine(path: PathSink, from: Point, to: Point, random: Random): void {
  const start = near(from, missFor(distance(from, to)), random);
  path.moveTo(start.x, start.y);
  sketchTo(path, from, to, random);
}

/** The rest of that line, from where the pen already is. */
function sketchTo(path: PathSink, from: Point, to: Point, random: Random): void {
  const miss = missFor(distance(from, to));
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const control = near(middle, 2 * miss, random);
  const end = near(to, miss, random);
  path.quadraticCurveTo(control.x, control.y, end.x, end.y);
}

function sidesOf(element: RectangleElement, radius: number): readonly Side[] {
  if (isDiamond(element)) return diamondSides(element, radius);
  const { x, y } = element;
  const r = cornerOf(element, radius);
  const right = x + element.width;
  const bottom = y + element.height;
  return [
    { from: { x: x + r, y }, to: { x: right - r, y }, corner: { x: right, y } },
    {
      from: { x: right, y: y + r },
      to: { x: right, y: bottom - r },
      corner: { x: right, y: bottom },
    },
    { from: { x: right - r, y: bottom }, to: { x: x + r, y: bottom }, corner: { x, y: bottom } },
    { from: { x, y: bottom - r }, to: { x, y: y + r }, corner: { x, y } },
  ];
}

function sketchSides(path: PathSink, box: Box, sides: readonly Side[], random: Random): void {
  const [first] = sides;
  if (!first) return;
  // Square corners, where each side goes all the way.
  if (sides.every(({ to, corner }) => to.x === corner.x && to.y === corner.y)) {
    for (const { from, to } of sides) sketchLine(path, from, to, random);
    return;
  }
  // Without lifting the pen, and ending a bit away from where it started.
  const miss = missFor(Math.min(box.width, box.height));
  const start = near(first.from, miss, random);
  path.moveTo(start.x, start.y);
  sides.forEach(({ from, to, corner }, index) => {
    const middle = near({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, 2 * miss, random);
    const end = near(to, miss, random);
    const next = near((sides[index + 1] ?? first).from, miss, random);
    path.quadraticCurveTo(middle.x, middle.y, end.x, end.y);
    path.quadraticCurveTo(corner.x, corner.y, next.x, next.y);
  });
}

function sketchEllipse(path: PathSink, box: Box, random: Random): void {
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const miss = missFor(Math.min(box.width, box.height));
  // The curve goes inside of these points, which are far enough out to make up for it.
  const outside = 1 / Math.cos(Math.PI / ELLIPSE_POINTS);
  const first = random() * 2 * Math.PI;
  const points = Array.from({ length: ELLIPSE_POINTS + 2 }, (_, index) => {
    const angle = first + (index * 2 * Math.PI) / ELLIPSE_POINTS;
    const point = {
      x: center.x + (box.width / 2) * outside * Math.cos(angle),
      y: center.y + (box.height / 2) * outside * Math.sin(angle),
    };
    return near(point, 1.5 * miss, random);
  });
  points.forEach((point, index) => {
    const next = points[index + 1];
    if (!next) return;
    const middle = { x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 };
    if (index === 0) path.moveTo(middle.x, middle.y);
    else path.quadraticCurveTo(point.x, point.y, middle.x, middle.y);
  });
}

function sketchArrow(path: PathSink, arrow: ArrowElement, radius: number, random: Random): void {
  const { start, end } = arrow;
  if (isElbow(arrow)) {
    sketchElbow(path, elbowSides(arrow, radius, MISS), random);
    return;
  }
  if (hasFilledHead(arrow) || hasBar(arrow)) {
    traceCurves(path, sketchCurves(shortenedCurves(arrow, MISS), random));
    return;
  }
  if (hasPoints(arrow)) {
    const stops = arrowStops(arrow);
    const missed = stops.map((stop, index) => {
      const next = stops[index + 1] ?? stops[index - 1] ?? stop;
      return near(stop, missFor(distance(stop, next)), random);
    });
    traceCurves(path, curvesThrough(missed));
    return;
  }
  const control = arrowControl(arrow);
  if (!control) {
    sketchLine(path, start, end, random);
    return;
  }
  const miss = missFor(Math.hypot(end.x - start.x, end.y - start.y));
  const from = near(start, miss, random);
  const through = near(control, 2 * miss, random);
  const to = near(end, miss, random);
  path.moveTo(from.x, from.y);
  path.quadraticCurveTo(through.x, through.y, to.x, to.y);
}

/** As the sides of a box: one line for each piece, or without lifting the pen at round corners. */
function sketchElbow(path: PathSink, sides: readonly Side[], random: Random): void {
  let corner: Point | null = null;
  for (const { from, to, corner: next } of sides) {
    if (corner === null || isSamePoint(corner, from)) sketchLine(path, from, to, random);
    else {
      const miss = missFor(distance(from, to));
      const start = near(from, miss, random);
      path.quadraticCurveTo(corner.x, corner.y, start.x, start.y);
      sketchTo(path, from, to, random);
    }
    corner = next;
  }
}

/** Misses where the curves meet, which takes the control points along so that there are no corners. */
function sketchCurves(curves: readonly Curve[], random: Random): readonly Curve[] {
  const isAlone = curves.length === 1;
  let before: Point | null = null;
  return curves.map(({ from, control1, control2, to }) => {
    const miss = missFor(distance(from, to));
    const first: Point = before ?? near(NOWHERE, miss, random);
    const last = near(NOWHERE, miss, random);
    // One curve on its own also bends a bit, as other lines do.
    const bow = isAlone ? near(NOWHERE, (4 / 3) * miss, random) : NOWHERE;
    before = last;
    return {
      from: add(from, first),
      control1: add(add(control1, first), bow),
      control2: add(add(control2, last), bow),
      to: add(to, last),
    };
  });
}

const NOWHERE: Point = { x: 0, y: 0 };
const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });

/** The same numbers every time for the same text: FNV-1a for the seed, and then Mulberry32. */
function randomFrom(text: string): Random {
  let seed = 0x811c9dc5;
  for (let index = 0; index < text.length; index++)
    seed = Math.imul(seed ^ text.charCodeAt(index), 0x01000193);
  return seededRandom(seed);
}

/** Mulberry32, because `Math.random` cannot be seeded. */
export function seededRandom(seed: number): Random {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}
