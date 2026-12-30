/** The lines of each element, for the canvas and for SVG files. */
import type { ArrowElement, BoardSettings, CanvasElement, FreehandElement } from '@canvasly/shared';
import { getStroke } from 'perfect-freehand';
import {
  arrowControl,
  arrowHead,
  arrowStops,
  type Box,
  curvesThrough,
  freehandPoints,
  hasPoints,
  isHighlighter,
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

/** The outline of a shape or a note, or the line and the head of an arrow, before rotating. */
export function tracePath(
  path: PathSink,
  element: CanvasElement,
  { radius, codeRadius }: Look,
): void {
  switch (element.type) {
    case 'ellipse': {
      const radiusX = element.width / 2;
      const radiusY = element.height / 2;
      path.ellipse(element.x + radiusX, element.y + radiusY, radiusX, radiusY, 0, 0, 2 * Math.PI);
      break;
    }
    case 'arrow':
      traceArrowLine(path, element);
      traceArrowHead(path, element);
      break;
    case 'rectangle':
    case 'sticky':
      traceBox(path, element, radius);
      break;
    case 'code':
      traceBox(path, element, codeRadius);
      break;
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

const cornerOf = ({ width, height }: Box, radius: number) =>
  Math.min(radius, width / 2, height / 2);

export function traceArrowLine(path: PathSink, arrow: ArrowElement): void {
  const { start, end } = arrow;
  if (hasPoints(arrow)) {
    traceCurves(path, arrowStops(arrow));
    return;
  }
  const control = arrowControl(arrow);
  path.moveTo(start.x, start.y);
  if (control) path.quadraticCurveTo(control.x, control.y, end.x, end.y);
  else path.lineTo(end.x, end.y);
}

function traceCurves(path: PathSink, points: readonly Point[]): void {
  curvesThrough(points).forEach(({ from, control1, control2, to }, index) => {
    if (index === 0) path.moveTo(from.x, from.y);
    path.bezierCurveTo(control1.x, control1.y, control2.x, control2.y, to.x, to.y);
  });
}

export function traceArrowHead(path: PathSink, arrow: ArrowElement): void {
  const { end } = arrow;
  const [left, right] = arrowHead(arrow);
  path.moveTo(left.x, left.y);
  path.lineTo(end.x, end.y);
  path.lineTo(right.x, right.y);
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
        sketchBox(path, element, cornerOf(element, radius), random);
        break;
      case 'ellipse':
        sketchEllipse(path, element, random);
        break;
      case 'arrow':
        sketchArrow(path, element, random);
        break;
    }
  }
}

/** The head on its own, for a dashed arrow. */
export function traceSketchedHead(path: PathSink, arrow: ArrowElement): void {
  const random = randomFrom(`${arrow.id}-head`);
  for (const corner of arrowHead(arrow)) sketchLine(path, corner, arrow.end, random);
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
  const miss = missFor(Math.hypot(to.x - from.x, to.y - from.y));
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const start = near(from, miss, random);
  const control = near(middle, 2 * miss, random);
  const end = near(to, miss, random);
  path.moveTo(start.x, start.y);
  path.quadraticCurveTo(control.x, control.y, end.x, end.y);
}

function sketchBox(path: PathSink, box: Box, r: number, random: Random): void {
  const { x, y } = box;
  const right = x + box.width;
  const bottom = y + box.height;
  const sides = [
    [
      { x: x + r, y },
      { x: right - r, y },
      { x: right, y },
    ],
    [
      { x: right, y: y + r },
      { x: right, y: bottom - r },
      { x: right, y: bottom },
    ],
    [
      { x: right - r, y: bottom },
      { x: x + r, y: bottom },
      { x, y: bottom },
    ],
    [
      { x, y: bottom - r },
      { x, y: y + r },
      { x, y },
    ],
  ] as const;
  if (r === 0) {
    for (const [from, to] of sides) sketchLine(path, from, to, random);
    return;
  }
  // Without lifting the pen, and ending a bit away from where it started.
  const miss = missFor(Math.min(box.width, box.height));
  const start = near(sides[0][0], miss, random);
  path.moveTo(start.x, start.y);
  sides.forEach(([from, to, corner], index) => {
    const middle = near({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, 2 * miss, random);
    const end = near(to, miss, random);
    const next = near((sides[index + 1] ?? sides[0])[0], miss, random);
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

function sketchArrow(path: PathSink, arrow: ArrowElement, random: Random): void {
  const { start, end } = arrow;
  if (hasPoints(arrow)) {
    const stops = arrowStops(arrow);
    traceCurves(
      path,
      stops.map((stop, index) => {
        const next = stops[index + 1] ?? stops[index - 1] ?? stop;
        return near(stop, missFor(distance(stop, next)), random);
      }),
    );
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
