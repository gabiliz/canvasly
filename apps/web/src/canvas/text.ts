import type {
  BoxElement,
  CanvasElement,
  CodeElement,
  StickyElement,
  TextElement,
} from '@canvasly/shared';
import { codeBoxSize } from './code.ts';
import { readableOn } from './colors.ts';
import {
  boxCenter,
  FRAME_NAME_HEIGHT,
  FRAME_NAME_SIZE,
  type FrameElement,
  frameName,
  isDiamond,
  isFrame,
  isShape,
  MAX_NAME_LENGTH,
  type ShapeElement,
  textOf,
} from './elements.ts';
import { type FontName, fontFamily } from './fonts.ts';
import { rotatePoint, type Size } from './geometry.ts';
import type { EditableElement } from './machine.ts';
import type { Context2D } from './renderer.ts';

export const TEXT_SIZE = 20;
export const STICKY_PADDING = 16;
export const LINE_HEIGHT = 1.25;
/** Between the text of a shape and the area that it can use. */
const SHAPE_PADDING = 8;
/** Lines are not narrower than this many times the size of the text: about six letters. */
const MIN_LINE_WIDTH = 3;
/** A shape gets wider for a word of up to this many times the size of the text. Longer ones break. */
const MAX_WORD_WIDTH = 12;

/** With a text that has a size. The name of a frame has no style. */
type SizedText = Exclude<EditableElement, FrameElement>;
type ColoredText = Exclude<SizedText, CodeElement>;

/** `boardText` is what can be read on the board itself, where there is nothing behind the text. */
export function textColorOf(element: ColoredText, boardText: string): string {
  const { color = 'auto' } = element;
  if (color !== 'auto') return color;
  return 'fill' in element && element.fill !== 'none' ? readableOn(element.fill) : boardText;
}

/** A note from before there was a choice has none, and neither has a shape or an arrow without text. */
export function textSizeOf({ fontSize = TEXT_SIZE }: SizedText): number {
  return fontSize;
}

/** Whether the size of its box depends on its text, and so on the font of the board. */
export function isSizedByText(
  element: CanvasElement,
): element is TextElement | StickyElement | ShapeElement {
  if (isShape(element)) return textOf(element) !== '';
  return element.type === 'text' || element.type === 'sticky';
}

/** Width of one line of text, in world units. */
export type MeasureText = (text: string, fontSize: number) => number;

/** The font of the board, as this thread has it. */
export interface BoardFont {
  readonly fontFamily: string;
  readonly measure: MeasureText;
}

export function createBoardFont(name: FontName, sans: string): BoardFont {
  const family = fontFamily(name, sans);
  return { fontFamily: family, measure: createMeasureText(family) };
}

export function createMeasureText(fontFamily: string): MeasureText {
  // A worker has no document, and older browsers have no `OffscreenCanvas`.
  const canvas =
    typeof document === 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
  const context = canvas.getContext('2d') as Context2D | null;
  return (text, fontSize) => {
    if (!context) return 0;
    context.font = `${fontSize}px ${fontFamily}`;
    return context.measureText(text).width;
  };
}

/**
 * From the top of a line to its baseline, for the current font of the context. It is where CSS would
 * put it, so text does not jump when the editor opens.
 */
export function baselineOffset(
  context: Context2D,
  fontSize: number,
  lineHeight = LINE_HEIGHT,
): number {
  const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } =
    context.measureText('x');
  return (fontSize * lineHeight - ascent - descent) / 2 + ascent;
}

/**
 * Breaks lines between words, and inside a word only when it is wider than the whole line. With
 * `keepsSpaces`, the ones at the end of a paragraph stay, because a text field that centers its
 * lines counts them.
 */
export function wrapText(
  text: string,
  maxWidth: number,
  measure: (text: string) => number,
  keepsSpaces = false,
) {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/(?<= )/)) {
      if (measure((line + word).trimEnd()) <= maxWidth) {
        line += word;
        continue;
      }
      if (line !== '') lines.push(line.trimEnd());
      line = '';
      for (const character of word) {
        if (line !== '' && measure((line + character).trimEnd()) > maxWidth) {
          lines.push(line);
          line = '';
        }
        line += character;
      }
    }
    lines.push(keepsSpaces && measure(line) <= maxWidth ? line : line.trimEnd());
  }
  return lines;
}

const frameLabels = new WeakMap<FrameElement, { label: FrameLabel; measure: MeasureText }>();

/** The name of a frame, over its top left corner. */
export interface FrameLabel {
  /** Ends in "…" when the frame is too narrow for the name, and is empty when it is tiny. */
  readonly line: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
}

export function frameLabel(frame: FrameElement, measure: MeasureText): FrameLabel {
  const cached = frameLabels.get(frame);
  if (cached?.measure === measure) return cached.label;
  const measureLine = (line: string) => measure(line, FRAME_NAME_SIZE);
  const line = shortened(frameName(frame), frame.width, measureLine);
  const label = {
    line,
    x: frame.x,
    y: frame.y - FRAME_NAME_HEIGHT,
    width: measureLine(line),
  };
  frameLabels.set(frame, { label, measure });
  return label;
}

function shortened(text: string, maxWidth: number, measure: (line: string) => number): string {
  if (measure(text) <= maxWidth) return text;
  const characters = [...text];
  const first = (count: number) => `${characters.slice(0, count).join('').trimEnd()}…`;
  let [fits, tooMany] = [0, characters.length];
  while (tooMany - fits > 1) {
    const middle = Math.floor((fits + tooMany) / 2);
    if (measure(first(middle)) <= maxWidth) fits = middle;
    else tooMany = middle;
  }
  return measure(first(fits)) <= maxWidth ? first(fits) : '';
}

const stickyLines = new WeakMap<StickyElement, { lines: string[]; measure: MeasureText }>();

/** Elements never change in place, so the lines of one can be kept until it is replaced. */
export function linesOfSticky(element: StickyElement, measure: MeasureText): string[] {
  const cached = stickyLines.get(element);
  // Another font breaks the lines in other places.
  if (cached?.measure === measure) return cached.lines;
  const fontSize = textSizeOf(element);
  const lines = wrapText(element.text, element.width - 2 * STICKY_PADDING, (text) =>
    measure(text, fontSize),
  );
  stickyLines.set(element, { lines, measure });
  return lines;
}

/** Lines that are centered, and where they go. The canvas, the text field and the SVG use it. */
export interface CenteredText {
  readonly lines: readonly string[];
  readonly fontSize: number;
  /** The middle of every line. */
  readonly x: number;
  /** Of the first line. */
  readonly y: number;
  /** Of the longest line. */
  readonly width: number;
  readonly height: number;
}

export interface ShapeText extends CenteredText {
  /** Where lines break. */
  readonly lineWidth: number;
  /** The shape is too small, so the text has to be cut at its outline. */
  readonly isCut: boolean;
}

/** How much of the width and of the height of its box is inside of a shape everywhere. */
function insideOf(shape: ShapeElement): number {
  if (shape.type === 'ellipse') return Math.SQRT1_2;
  return isDiamond(shape) ? 0.5 : 1;
}

/** Less in a tiny shape, where the padding would leave no place for the beginning of the text. */
const areaSide = (side: number) => Math.max(side - 2 * SHAPE_PADDING, side / 2);
/** The other way around. */
const paddedSide = (side: number) => Math.min(side + 2 * SHAPE_PADDING, side * 2);

/** The part of a shape that text can use, before rotating. It has the same center. */
export function textArea(shape: ShapeElement): Size {
  const share = insideOf(shape);
  return { width: areaSide(shape.width * share), height: areaSide(shape.height * share) };
}

const shapeTexts = new WeakMap<ShapeElement, { text: ShapeText; measure: MeasureText }>();
/** Sizes go through a multiplication and back, which is not exact. */
const ROUNDING = 0.01;

/** The text of a shape before rotating. Without one, it is the empty line where it would start. */
export function shapeText(shape: ShapeElement, measure: MeasureText): ShapeText {
  const cached = shapeTexts.get(shape);
  if (cached?.measure === measure) return cached.text;
  const area = textArea(shape);
  const fontSize = textSizeOf(shape);
  const measureLine = (line: string) => measure(line, fontSize);
  const word = widestWord(textOf(shape), measureLine);
  // In another font, a word can be a bit wider than the shape was made for. It takes some padding.
  const roomForWord = word <= shape.width * insideOf(shape) ? word : 0;
  const lineWidth = Math.max(area.width, MIN_LINE_WIDTH * fontSize, roomForWord);
  const lines = wrapText(textOf(shape), lineWidth, measureLine, true);
  const width = widthOf(lines, measureLine);
  const height = lines.length * fontSize * LINE_HEIGHT;
  const middle = boxCenter(shape);
  const isTall = height > area.height + ROUNDING;
  const text = {
    lines,
    fontSize,
    x: middle.x,
    // From the top when it does not fit, so that the beginning is what shows.
    y: middle.y - (isTall ? area.height : height) / 2,
    width,
    height,
    lineWidth,
    isCut: isTall || width > area.width + ROUNDING,
  };
  shapeTexts.set(shape, { text, measure });
  return text;
}

/** The lines of a text that is cut, without the ones that are completely outside of the shape. */
export function visibleLines(shape: ShapeElement, text: ShapeText): readonly string[] {
  if (!text.isCut) return text.lines;
  const room = shape.y + shape.height - text.y;
  return text.lines.slice(0, Math.ceil(room / (text.fontSize * LINE_HEIGHT)));
}

/** Not with `Math.max(...)`, which has a limit on how many it takes. */
export function widthOf(lines: readonly string[], measure: (line: string) => number): number {
  return lines.reduce((widest, line) => Math.max(widest, measure(line)), 0);
}

/** Lines only break at these, as in `wrapText`. */
const widestWord = (text: string, measure: (word: string) => number) =>
  widthOf(text.split(/[ \n]/), measure);

/** An empty text needs no room, so a shape without one keeps its size. */
function withShapeText(shape: ShapeElement, text: string, measure: MeasureText): ShapeElement {
  if (text === '') return { ...shape, text };
  const next = withRoomForWords({ ...shape, text }, measure);
  const { isCut, ...needed } = shapeText(next, measure);
  if (!isCut) return next;
  const share = insideOf(shape);
  return growFromTopLeft(
    next,
    Math.max(next.width, paddedSide(needed.width) / share),
    Math.max(next.height, paddedSide(needed.height) / share),
  );
}

/** Wide enough for the longest word, up to a limit, so that words do not break in the middle. */
function withRoomForWords(shape: ShapeElement, measure: MeasureText): ShapeElement {
  const fontSize = textSizeOf(shape);
  const word = widestWord(textOf(shape), (each) => measure(each, fontSize));
  const needed = Math.min(word, MAX_WORD_WIDTH * fontSize);
  if (needed <= textArea(shape).width + ROUNDING) return shape;
  return growFromTopLeft(shape, paddedSide(needed) / insideOf(shape), shape.height);
}

/**
 * Sets the text. Text and code take their size from it, and a note or a shape grows when it does not
 * fit. Of a frame, it is the name.
 */
export function withText<T extends EditableElement>(
  element: T,
  text: string,
  measure: MeasureText,
): T {
  // One line, also when someone pastes several.
  if (isFrame(element))
    return { ...element, name: text.replace(/\s/g, ' ').slice(0, MAX_NAME_LENGTH) };
  const next = { ...element, text } as SizedText;
  if (isShape(next)) return withShapeText(next, text, measure) as T;
  // The middle of an arrow has room for any text.
  if (next.type === 'arrow') return next as T;
  if (next.type === 'code') {
    const { width, height } = codeBoxSize(text, next.fontSize);
    return growFromTopLeft(next, width, height) as T;
  }
  if (next.type === 'text') {
    const lines = text.split('\n');
    const width = Math.max(1, ...lines.map((line) => measure(line, next.fontSize)));
    return growFromTopLeft(next, width, lines.length * next.fontSize * LINE_HEIGHT) as T;
  }
  const lines = linesOfSticky(next, measure).length;
  const needed = lines * textSizeOf(next) * LINE_HEIGHT + 2 * STICKY_PADDING;
  return growFromTopLeft(next, next.width, Math.max(next.height, needed)) as T;
}

/** Keeps the top-left corner in place, also when the element is rotated around its center. */
function growFromTopLeft<T extends BoxElement>(element: T, width: number, height: number): T {
  const { x, y, rotation } = element;
  const corner = rotatePoint({ x, y }, boxCenter(element), rotation);
  const half = rotatePoint({ x: width / 2, y: height / 2 }, { x: 0, y: 0 }, rotation);
  return {
    ...element,
    x: corner.x + half.x - width / 2,
    y: corner.y + half.y - height / 2,
    width,
    height,
  };
}
