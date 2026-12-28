/** Blocks of code: their size, and the color of each part. */
import type { CanvasElement, CodeElement } from '@canvasly/shared';
import type { TokenKind } from './code-themes.ts';
import { isLoaded, loadFont } from './fonts.ts';
import type { Token } from './highlight.ts';
import { type BoardFont, createBoardFont } from './text.ts';

export const CODE_SIZE = 16;
export const CODE_LINE_HEIGHT = 1.5;
const TAB = '  ';
/** In characters, so that an empty block already looks like one. */
const MIN_COLUMNS = 24;
/** For a fallback font, where the width of the characters may not be the same. */
const PADDING = 1;

let tokenize: ((code: string, language: string) => Token[]) | null = null;
let preparing: Promise<void> | null = null;
let font: BoardFont | null = null;

const isCodeReady = (): boolean => tokenize !== null && isLoaded('mono');

/** The font for code in this thread. */
export function codeFont(): BoardFont {
  font ??= createBoardFont('mono', '');
  return font;
}

/** Loads the font and the highlighter in this thread. Until then, code is plain text. */
export function prepareCode(): Promise<void> {
  if (isCodeReady()) return Promise.resolve();
  preparing ??= Promise.all([
    loadFont('mono').then(() => {
      font = null;
    }),
    import('./highlight.ts').then(
      (module) => {
        tokenize = module.tokenize;
      },
      // Without a connection. The next block of code tries again.
      () => {},
    ),
  ]).then(() => {
    preparing = null;
  });
  return preparing;
}

/** Whether something here needs what `prepareCode` loads. */
export function needsCode(elements: Iterable<CanvasElement>): boolean {
  if (isCodeReady()) return false;
  for (const element of elements) if (element.type === 'code') return true;
  return false;
}

/** The padding grows with the text, so resizing keeps the proportions. */
export const codePadding = ({ fontSize }: Pick<CodeElement, 'fontSize'>): number =>
  PADDING * fontSize;

/** The size of the block around this code. */
export function codeBoxSize(text: string, fontSize: number): { width: number; height: number } {
  const { measure } = codeFont();
  const lines = expandTabs(text).split('\n');
  const widths = lines.map((line) => measure(line, fontSize));
  const padding = 2 * codePadding({ fontSize });
  return {
    width: Math.max(measure('0', fontSize) * MIN_COLUMNS, ...widths) + padding,
    height: lines.length * fontSize * CODE_LINE_HEIGHT + padding,
  };
}

/** Part of a line, with one color. */
export interface CodeRun {
  readonly text: string;
  readonly kind: TokenKind;
}

const cache = new WeakMap<CodeElement, { lines: CodeRun[][]; isFinal: boolean }>();

/** Elements never change in place, so this is computed again only once the highlighter arrives. */
export function linesOfCode(element: CodeElement): readonly (readonly CodeRun[])[] {
  const isFinal = tokenize !== null;
  const cached = cache.get(element);
  if (cached?.isFinal === isFinal) return cached.lines;
  const code = expandTabs(element.text);
  const tokens = tokenize?.(code, element.language) ?? [{ text: code, kind: 'plain' }];
  const lines = splitLines(tokens);
  cache.set(element, { lines, isFinal });
  return lines;
}

function splitLines(tokens: readonly Token[]): CodeRun[][] {
  const lines: CodeRun[][] = [[]];
  for (const { text, kind } of tokens) {
    text.split('\n').forEach((part, index) => {
      if (index > 0) lines.push([]);
      if (part !== '') lines.at(-1)?.push({ text: part, kind });
    });
  }
  return lines;
}

const expandTabs = (text: string) => text.replaceAll('\t', TAB);
