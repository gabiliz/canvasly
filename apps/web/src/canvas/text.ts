import type { CodeElement, StickyElement, TextElement } from '@canvasly/shared';
import { codeBoxSize } from './code.ts';
import { readableOn } from './colors.ts';
import { boxCenter } from './elements.ts';
import { type FontName, fontFamily } from './fonts.ts';
import { rotatePoint } from './geometry.ts';
import type { Context2D } from './renderer.ts';

export const TEXT_SIZE = 20;
export const STICKY_PADDING = 16;
export const LINE_HEIGHT = 1.25;

/** `boardText` is what can be read on the board itself, where there is no note behind the text. */
export function textColorOf(element: TextElement | StickyElement, boardText: string): string {
  const { color = 'auto' } = element;
  if (color !== 'auto') return color;
  return element.type === 'sticky' ? readableOn(element.fill) : boardText;
}

/** A note from before there was a choice has none. */
export function textSizeOf({ fontSize = TEXT_SIZE }: TextElement | StickyElement | CodeElement) {
  return fontSize;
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

/** Breaks lines between words, and inside a word only when it is wider than the whole line. */
export function wrapText(text: string, maxWidth: number, measure: (text: string) => number) {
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
    lines.push(line.trimEnd());
  }
  return lines;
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

/** Sets the text. Text and code take their size from it, and a note grows when it does not fit. */
export function withText<T extends TextElement | StickyElement | CodeElement>(
  element: T,
  text: string,
  measure: MeasureText,
): T {
  const next: TextElement | StickyElement | CodeElement = { ...element, text };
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
function growFromTopLeft<T extends TextElement | StickyElement | CodeElement>(
  element: T,
  width: number,
  height: number,
): T {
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
