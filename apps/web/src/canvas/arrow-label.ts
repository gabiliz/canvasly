/** Where the text of an arrow goes. Only the text is saved, so everyone works this out. */
import type { ArrowElement, CanvasElement } from '@canvasly/shared';
import { arrowPoints, elementBounds, textOf } from './elements.ts';
import { type Bounds, distance, expandBounds, type Point, unionBounds } from './geometry.ts';
import {
  type CenteredText,
  LINE_HEIGHT,
  type MeasureText,
  textSizeOf,
  widthOf,
  wrapText,
} from './text.ts';

/** Lines break at this width whatever the length of the arrow, which changes with its ends. */
export const LABEL_WIDTH = 240;
/** Between the letters and the line. */
const LABEL_GAP = 6;
/** Lines drawn by hand go a bit out of the box of the arrow. */
const LINE_MARGIN = 20;

/**
 * The middle of an arrow by the length of its path. It only looks at the points of the path, so it
 * is right for any kind of arrow.
 */
export function arrowMiddle(arrow: ArrowElement): Point {
  const points = arrowPoints(arrow);
  const lengths = points.map((point, index) => distance(points[index - 1] ?? point, point));
  let left = lengths.reduce((total, length) => total + length, 0) / 2;
  for (const [index, to] of points.entries()) {
    const from = points[index - 1] ?? to;
    const length = lengths[index] ?? 0;
    if (length > 0 && left <= length) {
      const share = left / length;
      return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share };
    }
    left -= length;
  }
  return points[0] ?? arrow.start;
}

interface Lines {
  readonly lines: readonly string[];
  readonly width: number;
}

const MAX_LINES = 2_000;
/**
 * By text and size, because an attached arrow is a new object each time that its shapes move. When
 * the first map is full it becomes the second one, so what is still in use is never thrown away.
 */
const cachedLines = new WeakMap<MeasureText, [Map<string, Lines>, Map<string, Lines>]>();

function linesOf(text: string, fontSize: number, measure: MeasureText): Lines {
  const maps = cachedLines.get(measure) ?? [new Map(), new Map()];
  const [recent, older] = maps;
  const key = `${fontSize} ${text}`;
  const known = recent.get(key);
  if (known) return known;
  let found = older.get(key);
  if (!found) {
    const measureLine = (line: string) => measure(line, fontSize);
    const lines = wrapText(text, LABEL_WIDTH, measureLine, true);
    found = { lines, width: widthOf(lines, measureLine) };
  }
  const isFull = recent.size >= MAX_LINES;
  const next = isFull ? new Map<string, Lines>() : recent;
  cachedLines.set(measure, isFull ? [next, recent] : maps);
  next.set(key, found);
  return found;
}

const labels = new WeakMap<ArrowElement, { label: CenteredText; measure: MeasureText }>();

/** The text of an arrow with its ends resolved. Without one, it is the empty line where it starts. */
export function arrowLabel(arrow: ArrowElement, measure: MeasureText): CenteredText {
  const cached = labels.get(arrow);
  if (cached?.measure === measure) return cached.label;
  const fontSize = textSizeOf(arrow);
  const { lines, width } = linesOf(textOf(arrow), fontSize, measure);
  const height = lines.length * fontSize * LINE_HEIGHT;
  const { x, y } = arrowMiddle(arrow);
  const label = { lines, fontSize, x, y: y - height / 2, width, height };
  labels.set(arrow, { label, measure });
  return label;
}

/** The part of the board where the line of an arrow does not go, or `null` when it has no text. */
export function labelGap(element: CanvasElement, measure: MeasureText): Bounds | null {
  if (element.type !== 'arrow' || textOf(element) === '') return null;
  const { x, y, width, height } = arrowLabel(element, measure);
  return expandBounds(
    { minX: x - width / 2, minY: y, maxX: x + width / 2, maxY: y + height },
    LABEL_GAP,
  );
}

/** Everything that the element paints, with the text of an arrow, which can be wider than it. */
export function boundsWithText(element: CanvasElement, measure: MeasureText): Bounds {
  const bounds = elementBounds(element);
  const gap = labelGap(element, measure);
  return gap ? (unionBounds([bounds, gap]) ?? bounds) : bounds;
}

/** Contains the whole line and the gap. Clipping to what is between the two leaves the gap free. */
export function aroundLine(arrow: ArrowElement, measure: MeasureText): Bounds {
  return expandBounds(boundsWithText(arrow, measure), LINE_MARGIN);
}

/** To fill or to clip with `evenodd`, which leaves out what is inside of both. */
export function traceAround(path: RectSink, outside: Bounds, gap: Bounds): void {
  traceBounds(path, outside);
  traceBounds(path, gap);
}

type RectSink = Pick<CanvasPath, 'rect'>;

export function traceBounds(path: RectSink, { minX, minY, maxX, maxY }: Bounds): void {
  path.rect(minX, minY, maxX - minX, maxY - minY);
}
