import type { CanvasElement } from '@canvasly/shared';
import { createStore } from 'zustand/vanilla';
import { boundsWithText } from './arrow-label.ts';
import { releaseBindings } from './bindings.ts';
import {
  BOARD_FILE_EXTENSION,
  BoardFileError,
  opensAgain,
  readBoardFile,
  serializeBoard,
} from './board-file.ts';
import { MIN_ZOOM } from './camera.ts';
import { CODE_LINE_HEIGHT, codeFont, prepareCode } from './code.ts';
import { boardText } from './colors.ts';
import { countElements } from './element-labels.ts';
import type { CanvasEngine } from './engine.ts';
import { toSvg } from './export-svg.ts';
import { embeddedFont, loadFont } from './fonts.ts';
import { type Bounds, expandBounds, unionBounds } from './geometry.ts';
import { drawScene } from './renderer.ts';
import { comparePaintOrder, Scene } from './scene.ts';
import { type Look, lookOf } from './shapes.ts';
import { baselineOffset, createMeasureText, type MeasureText, withText } from './text.ts';

export type ExportFormat = 'png' | 'svg';

interface ExportStyle {
  readonly background: string;
  readonly text: string;
  readonly fontFamily: string;
  readonly look: Look;
  readonly fontCss: string;
}

const MARGIN = 20;

const PNG_SCALE = 2;
/** The smallest limits among current browsers, which are Safari's. */
const MAX_CANVAS_SIDE = 16_384;
const MAX_CANVAS_AREA = 8_192 * 8_192;

const URL_LIFETIME = 60_000;

const TOO_LARGE = {
  png: 'This is too large for a PNG. Select a smaller part, or export it as SVG.',
  svg: 'This is too large to export. Select a smaller part and try again.',
};

/** What went wrong with the last export, copy, save or opening of a file, for `BoardNotice`. */
export const boardNotice = createStore<string | null>(() => null);
/** Whether the last copy worked. */
export const imageCopied = createStore<boolean>(() => false);

export const COPIED_MESSAGE = 'Image copied';
/** How many elements the last opened file added. */
export const boardOpened = createStore<number | null>(() => null);
/** How many times someone asked to open a file. The command only has the engine, so it says it here. */
export const fileRequests = createStore<number>(() => 0);

export const requestFile = (): void => fileRequests.setState((count) => count + 1, true);

const TOO_LARGE_TO_OPEN =
  'Saved the board, but the file is too large to open again. To copy the board, select and paste it in parts.';
const UNSUPPORTED = 'This browser cannot copy images. Use Export as PNG instead.';
const REFUSED = 'The browser did not allow it. Try again, or use Export as PNG.';
const UNEXPECTED = 'Something went wrong in the browser. Try again, or select a smaller part.';

/** Its message is for the person. */
class ImageError extends Error {}

/** Downloads the selection, or the whole board when nothing is selected. */
export async function exportBoard(engine: CanvasEngine, format: ExportFormat): Promise<void> {
  forgetOutcome();
  try {
    const elements = chosenElements(engine);
    if (elements.length === 0) return;
    // The title can change while the file is made.
    const name = fileName(document.title, format);
    download(await createImage(engine, elements, format), name);
  } catch (error) {
    boardNotice.setState(`Could not export the board. ${reasonOf(error)}`, true);
  }
}

/** Downloads the whole board as it is saved, in a file that can be opened again. */
export function saveBoard(engine: CanvasEngine): void {
  forgetOutcome();
  try {
    const { settings } = engine.store.getState();
    const elements = [...engine.savedElements.values()];
    const file = new Blob([serializeBoard(elements, settings)], { type: 'application/json' });
    download(file, fileName(document.title, BOARD_FILE_EXTENSION));
    // Now, and not on the day that someone needs the file.
    if (!opensAgain(file, { elements, settings })) boardNotice.setState(TOO_LARGE_TO_OPEN, true);
  } catch {
    boardNotice.setState('Could not save the board. Something went wrong in the browser.', true);
  }
}

/**
 * Adds what a saved file has to the board. `signal` is aborted when the board is gone, because
 * reading takes a while.
 */
export async function openBoard(
  engine: CanvasEngine,
  file: Blob,
  signal: AbortSignal,
): Promise<void> {
  forgetOutcome();
  const fail = (reason: string) => boardNotice.setState(`Could not open the file. ${reason}`, true);
  try {
    const { elements, settings, leftOut } = await readBoardFile(file);
    if (signal.aborted || engine.store.getState().readOnly) return;
    engine.importBoard(elements, settings);
    boardOpened.setState(elements.length, true);
    if (leftOut > 0) {
      const are = leftOut === 1 ? 'is' : 'are';
      boardNotice.setState(
        `Opened the file, but left out ${countElements(leftOut)} that ${are} not valid.`,
        true,
      );
    }
  } catch (error) {
    if (signal.aborted) return;
    fail(error instanceof BoardFileError ? error.message : 'Something went wrong in the browser.');
  }
}

/**
 * Puts the same PNG on the clipboard. Safari only allows that while the click is being handled, so
 * the clipboard gets a promise of the image, and nothing here waits before the call.
 */
export async function copyImage(engine: CanvasEngine): Promise<void> {
  forgetOutcome();
  const fail = (reason: string) =>
    boardNotice.setState(`Could not copy the image. ${reason}`, true);
  const elements = chosenElements(engine);
  if (elements.length === 0) return;
  // Pages without https have no clipboard.
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    fail(UNSUPPORTED);
    return;
  }
  const image = createImage(engine, elements, 'png');
  // Also when the browser refuses before it looks at the image.
  image.catch(() => {});
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
    imageCopied.setState(true, true);
  } catch (error) {
    // A browser can reject with its own error when it is the image that could not be made.
    const failure = await image.then(
      () => error,
      (reason: unknown) => reason,
    );
    if (failure instanceof ImageError) fail(failure.message);
    else if (nameOf(failure) === 'NotAllowedError') fail(REFUSED);
    // Without support for a promise of an image, `ClipboardItem` throws a `TypeError`.
    else if (nameOf(failure) === 'NotSupportedError' || failure instanceof TypeError)
      fail(UNSUPPORTED);
    else fail(UNEXPECTED);
  }
}

function forgetOutcome(): void {
  boardNotice.setState(null, true);
  boardOpened.setState(null, true);
  imageCopied.setState(false, true);
}

const nameOf = (error: unknown) =>
  typeof error === 'object' && error !== null && 'name' in error ? error.name : null;

const reasonOf = (error: unknown) => (error instanceof ImageError ? error.message : UNEXPECTED);

/** The selection, or the whole board when nothing is selected, in paint order. */
function chosenElements(engine: CanvasEngine): CanvasElement[] {
  const selected = engine.selectedElements;
  return selected.length > 0 ? selected.sort(comparePaintOrder) : engine.elements;
}

/** Takes what it needs from the engine at once, so later changes do not reach the image. */
async function createImage(
  engine: CanvasEngine,
  elements: readonly CanvasElement[],
  format: ExportFormat,
): Promise<Blob> {
  const { settings } = engine.store.getState();
  const { fontFamily } = engine;
  const { background, font } = settings;
  const text = boardText(settings);
  const hasCode = elements.some(({ type }) => type === 'code');
  await Promise.all([loadFont(font), hasCode && prepareCode()]);
  // Code has the same font as a board in Mono.
  const fonts = [...new Set([font, ...(hasCode ? (['mono'] as const) : [])])];
  const style = {
    ...(text === null ? lightTheme() : { background, text }),
    fontFamily,
    look: lookOf(settings),
    // Without the font, the text is only less pretty.
    fontCss:
      format === 'svg' ? (await Promise.all(fonts.map(embeddedFont)).catch(() => [])).join('') : '',
  };
  return createFile(elements, style, format);
}

/**
 * For a board without a color of its own, which on screen follows the theme. A file is always light,
 * also when the theme on screen is not.
 */
function lightTheme(): Pick<ExportStyle, 'background' | 'text'> {
  const probe = document.createElement('div');
  probe.dataset.theme = 'light';
  document.body.append(probe);
  const styles = getComputedStyle(probe);
  const colors = {
    background: styles.getPropertyValue('--forge-color-bg-canvas').trim(),
    text: styles.getPropertyValue('--forge-color-fg-default').trim(),
  };
  probe.remove();
  return colors;
}

async function createFile(
  elements: readonly CanvasElement[],
  style: ExportStyle,
  format: ExportFormat,
): Promise<Blob> {
  const { fontFamily, background, text: textColor, look, fontCss } = style;
  const measure = createMeasureText(fontFamily);
  const bounds = exportBounds(elements, measure);
  // Coordinates can be any number, and the distance between two of them can be infinite.
  if (!Number.isFinite(bounds.maxX - bounds.minX) || !Number.isFinite(bounds.maxY - bounds.minY))
    throw new ImageError(TOO_LARGE[format]);
  if (format === 'png') return toPng(elements, bounds, style, measure);

  const context = document.createElement('canvas').getContext('2d');
  if (!context) throw new Error('No 2D context');
  const baseline = (fontSize: number) => {
    context.font = `${fontSize}px ${fontFamily}`;
    return baselineOffset(context, fontSize);
  };
  const codeBaseline = (fontSize: number) => {
    context.font = `${fontSize}px ${codeFont().fontFamily}`;
    return baselineOffset(context, fontSize, CODE_LINE_HEIGHT);
  };
  const svg = toSvg(elements, bounds, {
    fontFamily,
    textColor,
    background,
    look,
    fontCss,
    measure,
    baseline,
    codeBaseline,
  });
  return new Blob([svg], { type: 'image/svg+xml' });
}

function exportBounds(elements: readonly CanvasElement[], measure: MeasureText): Bounds {
  const painted = elements.map((element) =>
    // Its size comes from the fonts of whoever wrote it, and it is drawn with the ones here.
    boundsWithText(
      element.type === 'text' ? withText(element, element.text, measure) : element,
      measure,
    ),
  );
  // There is at least one element.
  return expandBounds(unionBounds(painted) as Bounds, MARGIN);
}

/** At twice the size, or as large as the browser can make it. */
async function toPng(
  elements: readonly CanvasElement[],
  bounds: Bounds,
  { background, text: textColor, fontFamily, look }: ExportStyle,
  measure: MeasureText,
): Promise<Blob> {
  // The arrows are already resolved, and what they point at may not be in the selection.
  const released = elements.map((element) => releaseBindings(element, new Set()));
  const scene = new Scene(released, measure);
  const style = { fontFamily, textColor, gridColor: '', gridMajor: false, look, measure };
  // Browsers do not say what their limit is, and it can also depend on the memory that is left.
  for (let scale = pngScale(bounds); scale >= MIN_ZOOM; scale /= 2) {
    const canvas = drawAt(scale, scene, bounds, style, background);
    const blob = canvas && (await new Promise<Blob | null>((done) => canvas.toBlob(done)));
    if (blob) return blob;
  }
  // Smaller than the board can be on screen, so nothing would be recognizable.
  throw new ImageError(TOO_LARGE.png);
}

/** The scale of the PNG that fits in the canvas of any current browser. */
export function pngScale({ minX, minY, maxX, maxY }: Bounds): number {
  const width = maxX - minX;
  const height = maxY - minY;
  return Math.min(
    PNG_SCALE,
    MAX_CANVAS_SIDE / Math.max(width, height),
    // Two roots, because the area of a huge board can be infinite.
    Math.sqrt(MAX_CANVAS_AREA / width) / Math.sqrt(height),
  );
}

/** Returns `null` when the canvas is too large for the browser. */
function drawAt(
  scale: number,
  scene: Scene,
  { minX, minY, maxX, maxY }: Bounds,
  style: Parameters<typeof drawScene>[3],
  background: string,
): HTMLCanvasElement | null {
  const size = { width: maxX - minX, height: maxY - minY };
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(size.width * scale));
  canvas.height = Math.max(1, Math.floor(size.height * scale));
  const context = canvas.getContext('2d');
  if (!context) return null;
  drawScene({ context, size, pixelRatio: scale }, scene, { x: minX, y: minY, zoom: 1 }, style);
  // Behind what is there, because `drawScene` starts by clearing everything.
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalCompositeOperation = 'destination-over';
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  // Some browsers draw nothing on a canvas that is too large, and do not say so.
  const [, , , alpha] = context.getImageData(canvas.width - 1, canvas.height - 1, 1, 1).data;
  return alpha === 255 ? canvas : null;
}

const MAX_NAME_LENGTH = 60;

/** Without what file systems forbid, or what could hide the real extension. */
export function fileName(title: string, extension: string): string {
  const safe = title
    .replace(/[\p{Cc}\p{Cs}\p{Bidi_Control}]/gu, '')
    .replace(/[\\/:*?"<>|]/g, '-')
    // Leading dots hide a file, and Windows drops the ones at the end.
    .replace(/^[\s.]+/, '');
  const short = [...safe].slice(0, MAX_NAME_LENGTH).join('');
  return `${short.replace(/[\s.]+$/, '') || 'board'}.${extension}`;
}

function download(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // The browser reads it after the click, and does not say when it has finished.
  setTimeout(() => URL.revokeObjectURL(url), URL_LIFETIME);
}
