import { type Bounds, clamp, type Point, type Size } from './geometry.ts';
import type { PinchMove } from './pinch.ts';

/**
 * `x` and `y` are the world point at the top-left corner of the screen, and `zoom` is the number of
 * screen pixels per world unit. So `screen = (world - camera) * zoom`.
 */
export interface Camera {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 16;

export function screenToWorld(camera: Camera, screen: Point): Point {
  return { x: screen.x / camera.zoom + camera.x, y: screen.y / camera.zoom + camera.y };
}

export function worldToScreen(camera: Camera, world: Point): Point {
  return { x: (world.x - camera.x) * camera.zoom, y: (world.y - camera.y) * camera.zoom };
}

/** Moves the content by a distance in screen pixels, so it follows the pointer at any zoom. */
export function panBy(camera: Camera, delta: Point): Camera {
  return {
    ...camera,
    x: camera.x - delta.x / camera.zoom,
    y: camera.y - delta.y / camera.zoom,
  };
}

/** Changes the zoom and keeps the world point under `anchor` (in screen pixels) where it is. */
export function zoomAt(camera: Camera, anchor: Point, zoom: number): Camera {
  const nextZoom = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
  const world = screenToWorld(camera, anchor);
  return {
    x: world.x - anchor.x / nextZoom,
    y: world.y - anchor.y / nextZoom,
    zoom: nextZoom,
  };
}

/**
 * Moves and zooms at once. What was under the middle of the two fingers stays under it, also at a
 * limit of the zoom, where the board only moves.
 */
export function pinchBy(camera: Camera, { from, to, scale }: PinchMove): Camera {
  const moved = panBy(camera, { x: to.x - from.x, y: to.y - from.y });
  return zoomAt(moved, to, camera.zoom * scale);
}

export function visibleBounds(camera: Camera, viewport: Size): Bounds {
  return {
    minX: camera.x,
    minY: camera.y,
    maxX: camera.x + viewport.width / camera.zoom,
    maxY: camera.y + viewport.height / camera.zoom,
  };
}

/** Centers `bounds` on the screen at the given zoom. */
export function centerOn(bounds: Bounds, viewport: Size, zoom: number): Camera {
  return {
    x: (bounds.minX + bounds.maxX) / 2 - viewport.width / zoom / 2,
    y: (bounds.minY + bounds.maxY) / 2 - viewport.height / zoom / 2,
    zoom,
  };
}

/** Shows all of `bounds`, with `padding` screen pixels around it when the zoom limits allow it. */
export function fitBounds(bounds: Bounds, viewport: Size, padding: number): Camera {
  const width = Math.max(bounds.maxX - bounds.minX, 1);
  const height = Math.max(bounds.maxY - bounds.minY, 1);
  const zoom = Math.min(
    Math.max(viewport.width - 2 * padding, 1) / width,
    Math.max(viewport.height - 2 * padding, 1) / height,
  );
  return centerOn(bounds, viewport, clamp(zoom, MIN_ZOOM, MAX_ZOOM));
}
