/** Puts frames on the two canvases of a board. The engine decides what is in a frame, and when. */
import type { CanvasElement } from '@canvasly/shared';
import type { Camera } from './camera.ts';
import type { FontName } from './fonts.ts';
import type { Size } from './geometry.ts';
import {
  type Context2D,
  drawOverlay,
  drawScene,
  type OverlayModel,
  type OverlayStyle,
  type SceneStyle,
  type Surface,
} from './renderer.ts';
import type { Scene } from './scene.ts';
import type { BoardFont } from './text.ts';

/** Everything that a frame needs besides the elements. Plain data, so it can go to a worker. */
export interface Frame {
  readonly size: Size;
  readonly pixelRatio: number;
  readonly camera: Camera;
  /** `null` when the elements look the same as in the last frame. */
  readonly scene: SceneFrame | null;
  readonly overlay: OverlayFrame;
}

export interface SceneFrame {
  readonly style: Omit<SceneStyle, keyof BoardFont>;
  /** By name, because each thread has to load it. */
  readonly font: FontName;
  /** What the page uses, for the font `sans`. */
  readonly sansFont: string;
  readonly grid: boolean;
  readonly editingId: string | null;
}

/** Points at the elements by id. */
export interface OverlayFrame extends Omit<OverlayModel, 'highlighted' | 'selected'> {
  readonly highlighted: string | null;
  readonly selected: ReadonlySet<string>;
  readonly style: Omit<OverlayStyle, 'measure'>;
}

/** How long a frame took, in milliseconds. */
export interface PaintTime {
  /** Finding the elements in view and issuing the canvas commands. */
  readonly draw: number;
  /** From asking for the frame until it was drawn. */
  readonly latency: number;
}

export interface Painter {
  /** The scene changed. It only shows in the next frame. */
  apply(changed: Iterable<CanvasElement>, removed: Iterable<string>): void;
  draw(frame: Frame): void;
  destroy(): void;
}

export interface Canvases<T = HTMLCanvasElement> {
  /** The elements. Redrawn when they or the camera change. */
  readonly scene: T;
  /** Selection, handles and guides, on top. Redrawn on its own while hovering. */
  readonly overlay: T;
}

/** Draws at once, on this thread, from the scene of the engine. */
export class MainPainter implements Painter {
  readonly #canvases: Canvases;
  readonly #scene: Scene;
  readonly #font: () => BoardFont;
  readonly #onPaint: ((time: PaintTime) => void) | undefined;

  constructor(
    canvases: Canvases,
    scene: Scene,
    font: () => BoardFont,
    onPaint?: (time: PaintTime) => void,
  ) {
    this.#canvases = canvases;
    this.#scene = scene;
    this.#font = font;
    this.#onPaint = onPaint;
  }

  /** Nothing to do, because it is the same scene. */
  apply(): void {}

  draw(frame: Frame): void {
    const start = performance.now();
    paint(this.#canvases, this.#scene, frame, this.#font());
    const draw = performance.now() - start;
    this.#onPaint?.({ draw, latency: draw });
  }

  destroy(): void {}
}

/** What both threads do for a frame. */
export function paint(
  canvases: Canvases<HTMLCanvasElement | OffscreenCanvas>,
  scene: Scene,
  { size, pixelRatio, camera, scene: elements, overlay }: Frame,
  font: BoardFont,
): void {
  if (elements) {
    const surface = prepare(canvases.scene, size, pixelRatio);
    if (surface) drawScene(surface, scene, camera, { ...elements.style, ...font }, elements);
  }
  const surface = prepare(canvases.overlay, size, pixelRatio);
  if (!surface) return;
  const selected = [...overlay.selected].flatMap((id) => scene.get(id) ?? []);
  const highlighted = overlay.highlighted === null ? null : scene.get(overlay.highlighted);
  const model = { ...overlay, selected, highlighted: highlighted ?? null };
  drawOverlay(surface, model, camera, { ...overlay.style, measure: font.measure });
}

/** Matches the canvas to the screen's pixels. Resizing clears it, so only when needed. */
function prepare(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  size: Size,
  pixelRatio: number,
): Surface | null {
  const context = canvas.getContext('2d') as Context2D | null;
  if (!context) return null;
  const width = Math.round(size.width * pixelRatio);
  const height = Math.round(size.height * pixelRatio);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  return { context, size, pixelRatio };
}
