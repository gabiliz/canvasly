import type { CanvasElement, CodeElement } from '@canvasly/shared';
import { type Camera, visibleBounds, worldToScreen } from './camera.ts';
import { CODE_LINE_HEIGHT, codeFont, codePadding, linesOfCode } from './code.ts';
import { type CodeTheme, codeTheme } from './code-themes.ts';
import {
  arrowPoints,
  type Box,
  boxCenter,
  boxCorners,
  isBox,
  isHighlighter,
  STROKE_WIDTH,
  strokeWidthOf,
} from './elements.ts';
import type { Bounds, Point, Size } from './geometry.ts';
import type { HandlePosition } from './handles.ts';
import type { Handle } from './machine.ts';
import type { Scene } from './scene.ts';
import {
  type Look,
  type PathSink,
  type SketchedElement,
  traceArrowHead,
  traceArrowLine,
  traceFreehand,
  tracePath,
  traceSketch,
  traceSketchedHead,
} from './shapes.ts';
import { GRID_SIZE, type Guide } from './snapping.ts';
import { dashPattern } from './styles.ts';
import {
  baselineOffset,
  LINE_HEIGHT,
  linesOfSticky,
  type MeasureText,
  STICKY_PADDING,
  TEXT_SIZE,
  textColorOf,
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
  for (const element of visible) {
    if (isBox(element) && element.rotation !== 0) {
      context.save();
      rotateContext(context, element);
      paint(context, element, style, element.id === editingId);
      context.restore();
    } else {
      paint(context, element, style, element.id === editingId);
    }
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
      break;
    case 'arrow':
      if (style.look.sketch) {
        strokeLine(context, element, element.dash, sketchPath(element, style.look));
        strokeLine(context, element, 'solid', sketchedHead(element));
        break;
      }
      context.beginPath();
      traceArrowLine(context, element);
      // A dashed head would not look like one.
      if (isDashed(element)) {
        strokeLine(context, element);
        context.beginPath();
      }
      traceArrowHead(context, element);
      strokeLine(context, element, 'solid');
      break;
    case 'freehand':
      context.fillStyle = element.stroke;
      if (isHighlighter(element)) context.globalAlpha = HIGHLIGHTER_OPACITY;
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
        TEXT_SIZE,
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
  }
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
const sketchedHead = cachedPath(traceSketchedHead);

/** Lines in a grid square of the stronger lines. */
const MAJOR_EVERY = 5;

function drawGrid(surface: Surface, camera: Camera, style: SceneStyle): void {
  const { context } = surface;
  let step = GRID_SIZE * camera.zoom;
  while (step < 10) step *= MAJOR_EVERY;
  context.strokeStyle = style.gridColor;
  context.lineWidth = 1;
  if (style.gridMajor) {
    context.globalAlpha = 0.35;
    strokeGrid(surface, camera, step);
    context.globalAlpha = 0.75;
    strokeGrid(surface, camera, step * MAJOR_EVERY);
    context.globalAlpha = 1;
  } else {
    strokeGrid(surface, camera, step);
  }
}

function strokeGrid({ context, size }: Surface, camera: Camera, step: number): void {
  const first = worldToScreen(camera, { x: 0, y: 0 });
  context.beginPath();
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
    context.save();
    setWorldUnits(surface, camera);
    if (isBox(model.highlighted)) rotateContext(context, model.highlighted);
    context.strokeStyle = style.accent;
    context.lineWidth = strokeWidthOf(model.highlighted) + 2 / camera.zoom;
    context.beginPath();
    tracePath(context, model.highlighted, style.look);
    context.stroke();
    context.restore();
  }

  context.strokeStyle = style.accent;
  context.lineWidth = 1;
  // One path for all of them, because everything on the board can be selected.
  context.beginPath();
  for (const element of model.selected) {
    if (isBox(element)) tracePolygon(context, boxCorners(element).map(toScreen));
    else {
      arrowPoints(element).forEach((point, index) => {
        const { x, y } = toScreen(point);
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      });
    }
  }
  if (model.frame && model.selected.length > 1)
    tracePolygon(context, boxCorners(model.frame).map(toScreen));
  if (model.selected.length > 0) context.stroke();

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
