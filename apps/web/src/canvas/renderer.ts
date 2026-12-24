import type { CanvasElement, FreehandElement } from '@canvasly/shared';
import { getStroke } from 'perfect-freehand';
import { type Camera, visibleBounds, worldToScreen } from './camera.ts';
import {
  arrowHead,
  type Box,
  boxCenter,
  boxCorners,
  FREEHAND_WIDTH,
  freehandPoints,
  isBox,
  STROKE_WIDTH,
} from './elements.ts';
import type { Bounds, Point, Size } from './geometry.ts';
import type { HandlePosition } from './handles.ts';
import type { Scene } from './scene.ts';
import { GRID_SIZE, type Guide } from './snapping.ts';
import {
  baselineOffset,
  LINE_HEIGHT,
  linesOfSticky,
  type MeasureText,
  STICKY_PADDING,
  STICKY_TEXT_COLOR,
  TEXT_SIZE,
} from './text.ts';

/** The same methods, on this thread or in a worker. */
export type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** What a shape is traced on: a canvas, or the path of an SVG file. */
export type PathSink = Pick<CanvasPath, 'moveTo' | 'lineTo' | 'rect' | 'ellipse' | 'closePath'>;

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
  if (grid) drawGrid(surface, camera, style.gridColor);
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
      tracePath(context, element);
      context.fillStyle = element.fill;
      context.fill();
      context.strokeStyle = element.stroke;
      context.stroke();
      break;
    case 'arrow':
      context.beginPath();
      tracePath(context, element);
      context.strokeStyle = element.stroke;
      context.stroke();
      break;
    case 'freehand':
      context.fillStyle = element.stroke;
      context.fill(freehandPath(element));
      break;
    case 'sticky':
      context.fillStyle = element.fill;
      context.fillRect(element.x, element.y, element.width, element.height);
      if (hideText || element.text === '') break;
      context.save();
      context.beginPath();
      context.rect(element.x, element.y, element.width, element.height);
      context.clip();
      context.fillStyle = STICKY_TEXT_COLOR;
      drawLines(
        context,
        linesOfSticky(element, style.measure),
        { x: element.x + STICKY_PADDING, y: element.y + STICKY_PADDING },
        TEXT_SIZE,
        style.fontFamily,
      );
      context.restore();
      break;
    case 'text':
      if (hideText) break;
      context.fillStyle = style.textColor;
      drawLines(context, element.text.split('\n'), element, element.fontSize, style.fontFamily);
      break;
  }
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

const freehandPaths = new WeakMap<FreehandElement, Path2D>();

/** Elements never change in place, so the outline is computed once for each. */
function freehandPath(element: FreehandElement): Path2D {
  let path = freehandPaths.get(element);
  if (!path) {
    path = new Path2D();
    traceFreehand(path, element);
    freehandPaths.set(element, path);
  }
  return path;
}

/** The outline of the stroke, to fill. */
export function traceFreehand(path: PathSink, element: FreehandElement): void {
  const outline = getStroke(
    freehandPoints(element).map(({ x, y }) => [x, y]),
    { size: FREEHAND_WIDTH, thinning: 0.5, smoothing: 0.5, streamline: 0.4 },
  );
  outline.forEach(([x = 0, y = 0], index) => {
    if (index === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  });
  path.closePath();
}

function drawGrid({ context, size }: Surface, camera: Camera, color: string): void {
  let step = GRID_SIZE * camera.zoom;
  while (step < 10) step *= 5;
  const first = worldToScreen(camera, { x: 0, y: 0 });
  context.strokeStyle = color;
  context.lineWidth = 1;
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
  readonly marquee: Bounds | null;
  readonly guides: readonly Guide[];
}

export interface OverlayStyle {
  readonly accent: string;
  readonly guide: string;
  readonly handleFill: string;
}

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
    context.lineWidth = STROKE_WIDTH + 2 / camera.zoom;
    context.beginPath();
    tracePath(context, model.highlighted);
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
      const start = toScreen(element.start);
      const end = toScreen(element.end);
      context.moveTo(start.x, start.y);
      context.lineTo(end.x, end.y);
    }
  }
  if (model.frame && model.selected.length > 1)
    tracePolygon(context, boxCorners(model.frame).map(toScreen));
  if (model.selected.length > 0) context.stroke();

  context.fillStyle = style.handleFill;
  context.lineWidth = 1.5;
  for (const { handle, screen } of model.handles) {
    context.beginPath();
    if (handle === 'rotate' || handle === 'start' || handle === 'end')
      context.arc(screen.x, screen.y, 5, 0, 2 * Math.PI);
    else context.rect(screen.x - 4, screen.y - 4, 8, 8);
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

/** The lines of every element but freehand, before rotating. */
export function tracePath(path: PathSink, element: CanvasElement): void {
  switch (element.type) {
    case 'ellipse': {
      const radiusX = element.width / 2;
      const radiusY = element.height / 2;
      path.ellipse(element.x + radiusX, element.y + radiusY, radiusX, radiusY, 0, 0, 2 * Math.PI);
      break;
    }
    case 'arrow': {
      const { start, end } = element;
      const [left, right] = arrowHead(element);
      path.moveTo(start.x, start.y);
      path.lineTo(end.x, end.y);
      path.moveTo(left.x, left.y);
      path.lineTo(end.x, end.y);
      path.lineTo(right.x, right.y);
      break;
    }
    default:
      path.rect(element.x, element.y, element.width, element.height);
  }
}
