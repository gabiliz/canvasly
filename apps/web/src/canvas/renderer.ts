import { type Camera, visibleBounds } from './camera.ts';
import { arrowHead, type CanvasElement, STROKE_WIDTH } from './elements.ts';
import type { Size } from './geometry.ts';
import type { Scene } from './scene.ts';

export interface Surface {
  readonly context: CanvasRenderingContext2D;
  /** In CSS pixels. */
  readonly size: Size;
  readonly pixelRatio: number;
}

/** Clears the surface and draws the elements in view. Returns how many it drew. */
export function drawScene(surface: Surface, scene: Scene, camera: Camera): number {
  const { context } = surface;
  beginFrame(surface, camera);
  const visible = scene.query(visibleBounds(camera, surface.size));
  context.lineWidth = STROKE_WIDTH;
  for (const element of visible) {
    context.strokeStyle = element.stroke;
    context.beginPath();
    tracePath(context, element);
    if (element.type !== 'arrow') {
      context.fillStyle = element.fill;
      context.fill();
    }
    context.stroke();
  }
  return visible.length;
}

/** Clears the surface and outlines one element, with the same line width at any zoom. */
export function drawHighlight(
  surface: Surface,
  element: CanvasElement | null,
  camera: Camera,
  color: string,
): void {
  const { context } = surface;
  beginFrame(surface, camera);
  if (!element) return;
  context.strokeStyle = color;
  context.lineWidth = STROKE_WIDTH + 2 / camera.zoom;
  context.beginPath();
  tracePath(context, element);
  context.stroke();
}

function beginFrame({ context, size, pixelRatio }: Surface, camera: Camera): void {
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.clearRect(0, 0, size.width, size.height);
  const scale = camera.zoom * pixelRatio;
  context.setTransform(scale, 0, 0, scale, -camera.x * scale, -camera.y * scale);
  context.lineCap = 'round';
  context.lineJoin = 'round';
}

function tracePath(context: CanvasRenderingContext2D, element: CanvasElement): void {
  switch (element.type) {
    case 'rectangle':
      context.rect(element.x, element.y, element.width, element.height);
      break;
    case 'ellipse': {
      const radiusX = element.width / 2;
      const radiusY = element.height / 2;
      context.ellipse(
        element.x + radiusX,
        element.y + radiusY,
        radiusX,
        radiusY,
        0,
        0,
        2 * Math.PI,
      );
      break;
    }
    case 'arrow': {
      const { start, end } = element;
      const [left, right] = arrowHead(element);
      context.moveTo(start.x, start.y);
      context.lineTo(end.x, end.y);
      context.moveTo(left.x, left.y);
      context.lineTo(end.x, end.y);
      context.lineTo(right.x, right.y);
      break;
    }
  }
}
