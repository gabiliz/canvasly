import type { ArrowElement, BoardSettings, CanvasElement, CodeElement } from '@canvasly/shared';
import {
  aroundLine,
  arrowLabel,
  boundsWithText,
  labelGap,
  traceAround,
  traceBounds,
} from './arrow-label.ts';
import { type Camera, visibleBounds, worldToScreen } from './camera.ts';
import { CODE_LINE_HEIGHT, codeFont, codePadding, linesOfCode } from './code.ts';
import { type CodeTheme, codeTheme } from './code-themes.ts';
import {
  arrowPoints,
  type Box,
  boxCenter,
  boxCorners,
  elementBounds,
  FRAME_NAME_SIZE,
  type FrameElement,
  hasFilledHead,
  hasOpenHead,
  isBox,
  isElbow,
  isHighlighter,
  opacityOf,
  type ShapeElement,
  STROKE_WIDTH,
  strokeWidthOf,
  textOf,
} from './elements.ts';
import { type Bounds, expandBounds, type Point, type Size, unionBounds } from './geometry.ts';
import type { HandlePosition } from './handles.ts';
import type { Handle } from './machine.ts';
import type { Scene } from './scene.ts';
import {
  type Look,
  type PathSink,
  type SketchedElement,
  traceArrowLine,
  traceFilledHeads,
  traceFreehand,
  traceOpenHeads,
  tracePath,
  traceSketch,
  traceSketchedFilledHeads,
  traceSketchedOpenHeads,
} from './shapes.ts';
import { GRID_SIZE, type Guide } from './snapping.ts';
import { dashPattern } from './styles.ts';
import {
  baselineOffset,
  type CenteredText,
  frameLabel,
  LINE_HEIGHT,
  linesOfSticky,
  type MeasureText,
  STICKY_PADDING,
  shapeText,
  textColorOf,
  textSizeOf,
  visibleLines,
  withText,
} from './text.ts';

/** The same methods, on this thread or in a worker. */
export type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Seen through this, text stays readable and other strokes can still be told apart. */
export const HIGHLIGHTER_OPACITY = 0.45;

export interface Surface {
  readonly context: Context2D;
  /** In CSS pixels. */
  readonly size: Size;
  readonly pixelRatio: number;
}

export interface SceneStyle {
  readonly fontFamily: string;
  readonly textColor: string;
  readonly gridColor: string;
  /** Makes every fifth line of the grid stronger, as on a cutting mat. */
  readonly gridMajor: boolean;
  readonly gridStyle?: NonNullable<BoardSettings['gridStyle']>;
  readonly look: Look;
  readonly measure: MeasureText;
}

export interface SceneOptions {
  readonly grid?: boolean;
  /** Element whose text is in the editor, which shows it instead. */
  readonly editingId?: string | null;
}

/** Clears the surface and draws the elements in view. */
export function drawScene(
  surface: Surface,
  scene: Scene,
  camera: Camera,
  style: SceneStyle,
  { grid = false, editingId = null }: SceneOptions = {},
): void {
  const { context } = surface;
  beginFrame(surface);
  if (grid) drawGrid(surface, camera, style);
  setWorldUnits(surface, camera);
  const visible = scene.query(visibleBounds(camera, surface.size));
  let index = -1;
  for (const element of visible) {
    index++;
    const opacity = opacityOf(element);
    if (opacity === 1) {
      paintRotated(context, element, style, editingId);
    } else if (isPaintedOnce(element, style.look, editingId)) {
      context.globalAlpha = opacity;
      paintRotated(context, element, style, editingId);
      context.globalAlpha = 1;
    } else {
      sheetFor(context).paint(surface, camera, visible, index, style, editingId);
    }
  }
}

function paintRotated(
  context: Context2D,
  element: CanvasElement,
  style: SceneStyle,
  editingId: string | null,
): void {
  if (isBox(element) && element.rotation !== 0) {
    context.save();
    rotateContext(context, element);
    paint(context, element, style, element.id === editingId);
    context.restore();
  } else {
    paint(context, element, style, element.id === editingId);
  }
}

function paint(
  context: Context2D,
  element: CanvasElement,
  style: SceneStyle,
  hideText: boolean,
): void {
  switch (element.type) {
    case 'rectangle':
    case 'ellipse':
      context.beginPath();
      tracePath(context, element, style.look);
      if (element.fill !== 'none') {
        context.fillStyle = element.fill;
        context.fill();
      }
      if (style.look.sketch)
        strokeLine(context, element, element.dash, sketchPath(element, style.look));
      else strokeLine(context, element);
      if (!hideText && textOf(element) !== '') drawShapeText(context, element, style);
      break;
    case 'arrow':
      drawArrow(context, element, style);
      if (hideText || textOf(element) === '') break;
      context.fillStyle = textColorOf(element, style.textColor);
      drawCentered(context, arrowLabel(element, style.measure), style.fontFamily);
      break;
    case 'freehand':
      context.fillStyle = element.stroke;
      if (isHighlighter(element)) context.globalAlpha = HIGHLIGHTER_OPACITY * opacityOf(element);
      context.fill(freehandPath(element));
      context.globalAlpha = 1;
      break;
    case 'sticky':
      context.fillStyle = element.fill;
      context.beginPath();
      tracePath(context, element, style.look);
      context.fill();
      if (hideText || element.text === '') break;
      context.save();
      context.beginPath();
      context.rect(element.x, element.y, element.width, element.height);
      context.clip();
      context.fillStyle = textColorOf(element, style.textColor);
      drawLines(
        context,
        linesOfSticky(element, style.measure),
        { x: element.x + STICKY_PADDING, y: element.y + STICKY_PADDING },
        textSizeOf(element),
        style.fontFamily,
      );
      context.restore();
      break;
    case 'code': {
      const theme = codeTheme(element.theme);
      context.beginPath();
      tracePath(context, element, style.look);
      context.fillStyle = theme.background;
      context.fill();
      context.strokeStyle = theme.border;
      context.lineWidth = 1;
      context.stroke();
      // Also while it is edited: the text field on top shows only its caret.
      drawCode(context, element, theme);
      break;
    }
    case 'text':
      if (hideText) break;
      context.fillStyle = textColorOf(element, style.textColor);
      drawLines(context, element.text.split('\n'), element, element.fontSize, style.fontFamily);
      break;
    case 'frame':
      drawFrame(context, element, style, hideText);
      break;
  }
}

/** With the ink of the board, and straight in every look. */
function drawFrame(
  context: Context2D,
  element: FrameElement,
  style: SceneStyle,
  hideName: boolean,
): void {
  context.beginPath();
  tracePath(context, element, style.look);
  context.strokeStyle = style.textColor;
  context.lineWidth = strokeWidthOf(element);
  context.stroke();
  const { line, x, y } = frameLabel(element, style.measure);
  if (hideName || line === '') return;
  context.fillStyle = style.textColor;
  drawLines(context, [line], { x, y }, FRAME_NAME_SIZE, style.fontFamily);
}

function drawArrow(context: Context2D, element: ArrowElement, style: SceneStyle): void {
  // Only the line stops at the text. The heads are always whole.
  const gap = labelGap(element, style.measure);
  if (style.look.sketch) {
    const line = sketchPath(element, style.look);
    if (gap) clipAround(context, element, gap, style.measure);
    strokeLine(context, element, element.dash, line);
    if (gap) context.restore();
    if (hasOpenHead(element)) strokeLine(context, element, 'solid', sketchedOpenHeads(element));
    if (hasFilledHead(element)) {
      context.fillStyle = element.stroke;
      context.fill(sketchedFilledHeads(element));
    }
    return;
  }
  if (gap) clipAround(context, element, gap, style.measure);
  context.beginPath();
  traceArrowLine(context, element, style.look);
  // A dashed head would not look like one.
  if (gap || isDashed(element)) {
    strokeLine(context, element);
    context.beginPath();
  }
  if (gap) context.restore();
  traceOpenHeads(context, element);
  strokeLine(context, element, 'solid');
  if (hasFilledHead(element)) {
    context.beginPath();
    traceFilledHeads(context, element);
    context.fillStyle = element.stroke;
    context.fill();
  }
}

/** Until `restore`, nothing is painted where the text goes, so what is behind it still shows. */
function clipAround(
  context: Context2D,
  arrow: ArrowElement,
  gap: Bounds,
  measure: MeasureText,
): void {
  context.save();
  context.beginPath();
  traceAround(context, aroundLine(arrow, measure), gap);
  context.clip('evenodd');
}

function drawShapeText(context: Context2D, element: ShapeElement, style: SceneStyle): void {
  const text = shapeText(element, style.measure);
  const lines = visibleLines(element, text);
  // Only when it is needed, because it takes time on every frame.
  if (text.isCut) {
    context.save();
    context.beginPath();
    tracePath(context, element, style.look);
    context.clip();
  }
  context.fillStyle = textColorOf(element, style.textColor);
  drawCentered(context, { ...text, lines }, style.fontFamily);
  if (text.isCut) context.restore();
}

function drawCentered(
  context: Context2D,
  { lines, x, y, fontSize }: CenteredText,
  fontFamily: string,
): void {
  context.textAlign = 'center';
  drawLines(context, lines, { x, y }, fontSize, fontFamily);
  // Everything else starts at its left side.
  context.textAlign = 'start';
}

type LinedElement = Extract<CanvasElement, { dash?: unknown }>;

const isDashed = ({ dash = 'solid' }: LinedElement) => dash !== 'solid';

/** Strokes the given path, or else the current one. */
function strokeLine(
  context: Context2D,
  element: LinedElement,
  dash = element.dash,
  path?: Path2D,
): void {
  const width = strokeWidthOf(element);
  context.strokeStyle = element.stroke;
  context.lineWidth = width;
  const pattern = dashPattern(dash, width);
  if (pattern.length > 0) context.setLineDash([...pattern]);
  if (path) context.stroke(path);
  else context.stroke();
  if (pattern.length > 0) context.setLineDash([]);
}

function drawLines(
  context: Context2D,
  lines: readonly string[],
  origin: Point,
  fontSize: number,
  fontFamily: string,
): void {
  context.font = `${fontSize}px ${fontFamily}`;
  const lineHeight = fontSize * LINE_HEIGHT;
  const baseline = baselineOffset(context, fontSize);
  lines.forEach((line, index) => {
    context.fillText(line, origin.x, origin.y + index * lineHeight + baseline);
  });
}

function drawCode(context: Context2D, element: CodeElement, theme: CodeTheme): void {
  const { fontSize } = element;
  context.font = `${fontSize}px ${codeFont().fontFamily}`;
  const padding = codePadding(element);
  const lineHeight = fontSize * CODE_LINE_HEIGHT;
  let y = element.y + padding + baselineOffset(context, fontSize, CODE_LINE_HEIGHT);
  for (const line of linesOfCode(element)) {
    let x = element.x + padding;
    for (const { text, kind } of line) {
      context.fillStyle = theme[kind];
      context.fillText(text, x, y);
      x += context.measureText(text).width;
    }
    y += lineHeight;
  }
}

/** Elements never change in place, so a path that takes long to compute is kept with each. */
function cachedPath<T extends CanvasElement>(
  trace: (path: PathSink, element: T, look: Look) => void,
) {
  const paths = new WeakMap<T, { path: Path2D; radius: number }>();
  return (element: T, look: Look = NO_LOOK): Path2D => {
    const cached = paths.get(element);
    if (cached?.radius === look.radius) return cached.path;
    const path = new Path2D();
    trace(path, element, look);
    paths.set(element, { path, radius: look.radius });
    return path;
  };
}

const NO_LOOK: Look = { sketch: false, radius: 0, codeRadius: 0 };
const freehandPath = cachedPath(traceFreehand);
const sketchPath = cachedPath<SketchedElement>(traceSketch);
const sketchedOpenHeads = cachedPath(traceSketchedOpenHeads);
const sketchedFilledHeads = cachedPath(traceSketchedFilledHeads);

// See-through elements

/**
 * Whether nothing of the element is painted over the rest of it. Each call can then be see-through by
 * itself, because no pixel is painted twice.
 */
function isPaintedOnce(element: CanvasElement, look: Look, editingId: string | null): boolean {
  switch (element.type) {
    case 'rectangle':
    case 'ellipse':
      return element.fill === 'none' && (textOf(element) === '' || element.id === editingId);
    case 'arrow':
      if (hasFilledHead(element) || textOf(element) !== '') return false;
      return !hasOpenHead(element) || !(look.sketch || isDashed(element));
    case 'freehand':
    // Its name is outside of its border.
    case 'frame':
      return true;
    case 'sticky':
      return element.text === '' || element.id === editingId;
    default:
      return false;
  }
}

/** In pixels of the canvas. An element that needs more is painted in several pieces. */
const SHEET_SIDE = 2048;
/** In world units, for lines drawn by hand, which miss by up to this much. */
const SKETCH_MARGIN = 4;

/** Part of the canvas, in its pixels. */
interface Area {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Where the elements with several parts are painted first, as if they were not see-through. Then
 * each is copied to the board with its opacity, so nothing shows where its parts overlap.
 *
 * Copying after every element is slow: the browser waits for the sheet each time. So all the next
 * ones that fit are painted on it at once, next to each other, and copied when it is their turn.
 */
class Sheet {
  readonly #canvas: HTMLCanvasElement | OffscreenCanvas;
  readonly #context: Context2D | null;
  /** Where each element is on the sheet, and where it goes on the board. */
  readonly #places = new Map<CanvasElement, { readonly at: Point; readonly area: Area }>();

  constructor() {
    this.#canvas = createCanvas(SHEET_SIDE);
    this.#context = this.#canvas.getContext('2d') as Context2D | null;
    if (!this.#context) return;
    this.#context.lineCap = 'round';
    this.#context.lineJoin = 'round';
  }

  /** Puts the element at this index on the board. The next ones are in the order of their turns. */
  paint(
    surface: Surface,
    camera: Camera,
    elements: readonly CanvasElement[],
    index: number,
    style: SceneStyle,
    editingId: string | null,
  ): void {
    const element = elements[index];
    if (!element) return;
    const draw = (each: CanvasElement, area: Area, at: Point) =>
      this.#draw(surface, camera, each, area, at, style, editingId);

    if (!this.#places.has(element)) {
      const area = areaOf(element, surface, camera, style);
      if (!area) return;
      if (isLarge(area)) {
        for (const piece of piecesOf(area)) {
          this.#clear();
          draw(element, piece, { x: 0, y: 0 });
          this.#copy(surface, piece, { x: 0, y: 0 }, opacityOf(element));
        }
        return;
      }
      this.#clear();
      this.#fill(surface, camera, elements, index, style, editingId);
      for (const [each, { area, at }] of this.#places) draw(each, area, at);
    }
    const place = this.#places.get(element);
    if (!place) return;
    this.#copy(surface, place.area, place.at, opacityOf(element));
    // In the next frame it can be elsewhere.
    this.#places.delete(element);
  }

  #clear(): void {
    this.#places.clear();
    this.#context?.setTransform(1, 0, 0, 1, 0, 0);
    this.#context?.clearRect(0, 0, SHEET_SIDE, SHEET_SIDE);
  }

  /** Gives a place to as many elements as fit, in rows, from this index on. */
  #fill(
    surface: Surface,
    camera: Camera,
    elements: readonly CanvasElement[],
    first: number,
    style: SceneStyle,
    editingId: string | null,
  ): void {
    let [x, y, rowHeight] = [0, 0, 0];
    for (let index = first; index < elements.length; index++) {
      const element = elements[index];
      if (!element || opacityOf(element) === 1) continue;
      if (isPaintedOnce(element, style.look, editingId)) continue;
      const area = areaOf(element, surface, camera, style);
      if (!area) continue;
      // It takes the whole sheet, so the ones after it have to wait.
      if (isLarge(area)) return;
      if (x + area.width > SHEET_SIDE) [x, y, rowHeight] = [0, y + rowHeight, 0];
      if (y + area.height > SHEET_SIDE) return;
      this.#places.set(element, { at: { x, y }, area });
      x += area.width;
      rowHeight = Math.max(rowHeight, area.height);
    }
  }

  #draw(
    { pixelRatio }: Surface,
    camera: Camera,
    element: CanvasElement,
    area: Area,
    at: Point,
    style: SceneStyle,
    editingId: string | null,
  ): void {
    const context = this.#context;
    if (!context) return;
    const scale = camera.zoom * pixelRatio;
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.beginPath();
    context.rect(at.x, at.y, area.width, area.height);
    context.clip();
    // Whole pixels away from where it goes, so that the edges of its lines are the same there.
    const x = at.x - area.x - camera.x * scale;
    const y = at.y - area.y - camera.y * scale;
    context.setTransform(scale, 0, 0, scale, x, y);
    paintRotated(context, element, style, editingId);
    context.restore();
  }

  #copy({ context }: Surface, { x, y, width, height }: Area, at: Point, opacity: number): void {
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = opacity;
    context.drawImage(this.#canvas, at.x, at.y, width, height, x, y, width, height);
    context.restore();
  }
}

/** One for each board, and only once it has something see-through, because it takes 16 MB. */
const sheets = new WeakMap<Context2D, Sheet>();

function sheetFor(context: Context2D): Sheet {
  const sheet = sheets.get(context) ?? new Sheet();
  sheets.set(context, sheet);
  return sheet;
}

/** The pixels of the canvas that an element can paint, or `null` when it paints none. */
function areaOf(
  element: CanvasElement,
  { size, pixelRatio }: Surface,
  camera: Camera,
  { measure }: SceneStyle,
): Area | null {
  const scale = camera.zoom * pixelRatio;
  const bounds = paintedBounds(element, measure);
  const x = Math.max(0, Math.floor((bounds.minX - camera.x) * scale) - 1);
  const y = Math.max(0, Math.floor((bounds.minY - camera.y) * scale) - 1);
  const right = Math.min(size.width * pixelRatio, (bounds.maxX - camera.x) * scale + 1);
  const bottom = Math.min(size.height * pixelRatio, (bounds.maxY - camera.y) * scale + 1);
  const width = Math.ceil(right) - x;
  const height = Math.ceil(bottom) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

function paintedBounds(element: CanvasElement, measure: MeasureText): Bounds {
  const bounds = boundsWithText(element, measure);
  // Letters reach out of their box.
  if (element.type === 'arrow' && textOf(element) !== '')
    return expandBounds(bounds, Math.max(SKETCH_MARGIN, textSizeOf(element) / 2));
  if (element.type !== 'text' && element.type !== 'code')
    return expandBounds(bounds, SKETCH_MARGIN);
  // The font of whoever wrote it can be narrower than the one here, and letters reach out of a line.
  const here = elementBounds(withText(element, element.text, measure));
  return expandBounds(unionBounds([bounds, here]) ?? bounds, element.fontSize / 2);
}

const isLarge = ({ width, height }: Area) => width > SHEET_SIDE || height > SHEET_SIDE;

function piecesOf({ x, y, width, height }: Area): Area[] {
  const pieces: Area[] = [];
  for (let top = 0; top < height; top += SHEET_SIDE)
    for (let left = 0; left < width; left += SHEET_SIDE)
      pieces.push({
        x: x + left,
        y: y + top,
        width: Math.min(SHEET_SIDE, width - left),
        height: Math.min(SHEET_SIDE, height - top),
      });
  return pieces;
}

/** A worker has no document, and older browsers have no `OffscreenCanvas`. */
function createCanvas(side: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof document === 'undefined') return new OffscreenCanvas(side, side);
  const canvas = document.createElement('canvas');
  canvas.width = side;
  canvas.height = side;
  return canvas;
}

/** Lines in a grid square of the stronger lines. */
const MAJOR_EVERY = 5;

function drawGrid(surface: Surface, camera: Camera, style: SceneStyle): void {
  const { context } = surface;
  let step = GRID_SIZE * camera.zoom;
  while (step < 10) step *= MAJOR_EVERY;
  if (style.gridStyle === 'dots') {
    dotGrid(surface, camera, step, style.gridColor);
    return;
  }
  const columns = style.gridStyle !== 'ruled';
  context.strokeStyle = style.gridColor;
  context.lineWidth = 1;
  if (style.gridMajor) {
    context.globalAlpha = 0.35;
    strokeGrid(surface, camera, step, columns);
    context.globalAlpha = 0.75;
    strokeGrid(surface, camera, step * MAJOR_EVERY, columns);
    context.globalAlpha = 1;
  } else {
    strokeGrid(surface, camera, step, columns);
  }
}

function strokeGrid(
  { context, size }: Surface,
  camera: Camera,
  step: number,
  columns: boolean,
): void {
  const first = worldToScreen(camera, { x: 0, y: 0 });
  context.beginPath();
  if (columns)
    for (let x = positiveModulo(first.x, step); x < size.width; x += step) {
      context.moveTo(Math.round(x) + 0.5, 0);
      context.lineTo(Math.round(x) + 0.5, size.height);
    }
  for (let y = positiveModulo(first.y, step); y < size.height; y += step) {
    context.moveTo(0, Math.round(y) + 0.5);
    context.lineTo(size.width, Math.round(y) + 0.5);
  }
  context.stroke();
}

/** In CSS pixels, whatever the zoom, like the width of the lines. */
const DOT_SIZE = 2.6;

/**
 * A dot where the lines would cross. Each row is one line with dashes of no length, whose round ends
 * are the dots. On 2,560 × 1,440 that is 72 lines instead of 9,216 circles, and takes 0.8 ms instead
 * of 3.2 until the pixels are there.
 */
function dotGrid({ context, size }: Surface, camera: Camera, step: number, color: string): void {
  const first = worldToScreen(camera, { x: 0, y: 0 });
  // From one step outside, for the dots that only show in part.
  const left = Math.round(positiveModulo(first.x, step)) + 0.5 - step;
  context.strokeStyle = color;
  context.lineWidth = DOT_SIZE;
  context.setLineDash([0, step]);
  context.beginPath();
  for (let y = positiveModulo(first.y, step) - step; y < size.height + DOT_SIZE; y += step) {
    context.moveTo(left, Math.round(y) + 0.5);
    context.lineTo(size.width + DOT_SIZE, Math.round(y) + 0.5);
  }
  context.stroke();
  context.setLineDash([]);
}

function positiveModulo(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

export interface OverlayModel {
  /** Element under the pointer, or the one an arrow is about to attach to. */
  readonly highlighted: CanvasElement | null;
  readonly selected: readonly CanvasElement[];
  readonly frame: Box | null;
  readonly handles: readonly HandlePosition[];
  /** The selected point of the selected arrow. */
  readonly point: number | null;
  readonly marquee: Bounds | null;
  readonly guides: readonly Guide[];
}

export interface OverlayStyle {
  readonly accent: string;
  readonly guide: string;
  readonly handleFill: string;
  readonly look: Look;
  readonly measure: MeasureText;
}

const ROUND_HANDLES: ReadonlySet<Handle> = new Set(['rotate', 'start', 'end']);

/** Clears the surface and draws everything that is about the interaction and not the board. */
export function drawOverlay(
  surface: Surface,
  model: OverlayModel,
  camera: Camera,
  style: OverlayStyle,
): void {
  const { context } = surface;
  beginFrame(surface);
  const toScreen = (point: Point) => worldToScreen(camera, point);

  if (model.highlighted) {
    const { highlighted } = model;
    const gap = labelGap(highlighted, style.measure);
    context.save();
    setWorldUnits(surface, camera);
    if (isBox(highlighted)) rotateContext(context, highlighted);
    context.strokeStyle = style.accent;
    context.lineWidth = strokeWidthOf(highlighted) + 2 / camera.zoom;
    if (gap && highlighted.type === 'arrow') {
      clipAround(context, highlighted, gap, style.measure);
      context.beginPath();
      traceArrowLine(context, highlighted, style.look);
      context.stroke();
      context.restore();
      context.beginPath();
      traceOpenHeads(context, highlighted);
      traceFilledHeads(context, highlighted);
      // Around the text, because the arrow can be so short that nothing else of it shows.
      traceBounds(context, gap);
    } else {
      context.beginPath();
      tracePath(context, highlighted, style.look);
    }
    context.stroke();
    context.restore();
  }

  context.strokeStyle = style.accent;
  context.lineWidth = 1;
  // One path for all of them, because everything on the board can be selected.
  context.beginPath();
  for (const element of model.selected) {
    if (isBox(element)) tracePolygon(context, boxCorners(element).map(toScreen));
    else if (textOf(element) === '' && !isElbow(element))
      tracePoints(context, arrowPoints(element).map(toScreen));
  }
  // In the units of the board, because their corners are as round as the ones of the arrow.
  context.save();
  setWorldUnits(surface, camera);
  for (const element of model.selected)
    if (element.type === 'arrow' && isElbow(element) && textOf(element) === '')
      traceArrowLine(context, element, style.look);
  context.restore();
  if (model.frame && model.selected.length > 1)
    tracePolygon(context, boxCorners(model.frame).map(toScreen));
  if (model.selected.length > 0) context.stroke();
  // Each of these has its own gap, so they cannot be in the same path.
  for (const element of model.selected) {
    const gap = labelGap(element, style.measure);
    if (!gap || element.type !== 'arrow') continue;
    context.save();
    setWorldUnits(surface, camera);
    clipAround(context, element, gap, style.measure);
    context.lineWidth = 1 / camera.zoom;
    context.beginPath();
    if (isElbow(element)) traceArrowLine(context, element, style.look);
    else tracePoints(context, arrowPoints(element));
    context.stroke();
    // The clip, and then the units of the board.
    context.restore();
    context.restore();
  }

  context.lineWidth = 1.5;
  for (const { handle, screen } of model.handles) {
    context.beginPath();
    const isPoint = typeof handle === 'object';
    // Smaller and filled, because there is no point there yet.
    const isNew = isPoint && handle.isNew;
    if (isPoint || ROUND_HANDLES.has(handle))
      context.arc(screen.x, screen.y, isNew ? 3 : 5, 0, 2 * Math.PI);
    else context.rect(screen.x - 4, screen.y - 4, 8, 8);
    const isFilled = isNew || (isPoint && handle.point === model.point);
    context.fillStyle = isFilled ? style.accent : style.handleFill;
    context.fill();
    context.stroke();
  }

  if (model.marquee) {
    const { minX, minY, maxX, maxY } = model.marquee;
    const from = toScreen({ x: minX, y: minY });
    const to = toScreen({ x: maxX, y: maxY });
    context.fillStyle = style.accent;
    context.globalAlpha = 0.1;
    context.fillRect(from.x, from.y, to.x - from.x, to.y - from.y);
    context.globalAlpha = 1;
    context.lineWidth = 1;
    context.strokeRect(from.x, from.y, to.x - from.x, to.y - from.y);
  }

  context.strokeStyle = style.guide;
  context.lineWidth = 1;
  for (const { axis, at, from, to } of model.guides) {
    const start = toScreen(axis === 'x' ? { x: at, y: from } : { x: from, y: at });
    const end = toScreen(axis === 'x' ? { x: at, y: to } : { x: to, y: at });
    context.beginPath();
    context.moveTo(start.x, start.y);
    context.lineTo(end.x, end.y);
    context.stroke();
  }
}

function beginFrame({ context, size, pixelRatio }: Surface): void {
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.clearRect(0, 0, size.width, size.height);
  context.lineCap = 'round';
  context.lineJoin = 'round';
}

function setWorldUnits({ context, pixelRatio }: Surface, camera: Camera): void {
  const scale = camera.zoom * pixelRatio;
  context.setTransform(scale, 0, 0, scale, -camera.x * scale, -camera.y * scale);
  context.lineWidth = STROKE_WIDTH;
}

function rotateContext(context: Context2D, box: Box): void {
  const { x, y } = boxCenter(box);
  context.translate(x, y);
  context.rotate(box.rotation);
  context.translate(-x, -y);
}

function tracePoints(context: Context2D, points: readonly Point[]): void {
  points.forEach(({ x, y }, index) => {
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  });
}

/**
 * Ends with a line and not with `closePath`, which takes longer the bigger the path is. With 5,000
 * selected elements in one path, it took 35 ms per frame in Chrome.
 */
function tracePolygon(context: Context2D, points: readonly Point[]): void {
  const last = points.at(-1);
  if (!last) return;
  context.moveTo(last.x, last.y);
  for (const { x, y } of points) context.lineTo(x, y);
}
