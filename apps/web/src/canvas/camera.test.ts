import { describe, expect, test } from 'vitest';
import {
  type Camera,
  centerOn,
  fitBounds,
  MAX_ZOOM,
  MIN_ZOOM,
  panBy,
  pinchBy,
  screenToWorld,
  visibleBounds,
  worldToScreen,
  zoomAt,
} from './camera.ts';

const camera: Camera = { x: 100, y: -50, zoom: 2 };
const viewport = { width: 800, height: 600 };

describe('coordinates', () => {
  test('converts between the screen and the world', () => {
    expect(screenToWorld(camera, { x: 0, y: 0 })).toEqual({ x: 100, y: -50 });
    expect(screenToWorld(camera, { x: 40, y: 20 })).toEqual({ x: 120, y: -40 });
    expect(worldToScreen(camera, { x: 120, y: -40 })).toEqual({ x: 40, y: 20 });
  });

  test('the two conversions undo each other', () => {
    const world = screenToWorld({ x: -3.7, y: 12.1, zoom: 0.37 }, { x: 311, y: 207 });
    const screen = worldToScreen({ x: -3.7, y: 12.1, zoom: 0.37 }, world);
    expect(screen.x).toBeCloseTo(311);
    expect(screen.y).toBeCloseTo(207);
  });

  test('the visible area shrinks as the zoom grows', () => {
    expect(visibleBounds(camera, viewport)).toEqual({ minX: 100, minY: -50, maxX: 500, maxY: 250 });
  });
});

test('panning moves the content by the same screen distance at any zoom', () => {
  const world = { x: 130, y: 10 };
  const before = worldToScreen(camera, world);
  const after = worldToScreen(panBy(camera, { x: 30, y: -12 }), world);
  expect(after.x - before.x).toBeCloseTo(30);
  expect(after.y - before.y).toBeCloseTo(-12);
});

describe('zoomAt', () => {
  const anchor = { x: 250, y: 400 };

  test.each([0.5, 1, 3.3, 1_000, 0])('keeps the point under the cursor at zoom %d', (zoom) => {
    const before = screenToWorld(camera, anchor);
    const after = screenToWorld(zoomAt(camera, anchor, zoom), anchor);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  test('stays within the limits', () => {
    expect(zoomAt(camera, anchor, 1_000).zoom).toBe(MAX_ZOOM);
    expect(zoomAt(camera, anchor, 0).zoom).toBe(MIN_ZOOM);
  });

  test('zooming in and back returns to the same view', () => {
    const back = zoomAt(zoomAt(camera, anchor, 5), anchor, camera.zoom);
    expect(back.x).toBeCloseTo(camera.x);
    expect(back.y).toBeCloseTo(camera.y);
  });
});

describe('pinchBy', () => {
  const from = { x: 250, y: 400 };
  const to = { x: 310, y: 330 };

  test.each([0.5, 1, 3, 1_000, 0])('keeps the point under the fingers, scaled by %d', (scale) => {
    const before = screenToWorld(camera, from);
    const after = screenToWorld(pinchBy(camera, { from, to, scale }), to);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  test('moves the board at a limit of the zoom', () => {
    const closest = { ...camera, zoom: MAX_ZOOM };
    expect(pinchBy(closest, { from, to, scale: 2 })).toEqual(
      panBy(closest, { x: to.x - from.x, y: to.y - from.y }),
    );
  });
});

describe('framing', () => {
  const bounds = { minX: 0, minY: 0, maxX: 2_000, maxY: 1_000 };

  test('centerOn puts the middle of the bounds in the middle of the screen', () => {
    const middle = worldToScreen(centerOn(bounds, viewport, 3), { x: 1_000, y: 500 });
    expect(middle.x).toBeCloseTo(400);
    expect(middle.y).toBeCloseTo(300);
  });

  test('fitBounds shows everything and leaves the padding on the tight side', () => {
    const fitted = fitBounds(bounds, viewport, 40);
    expect(worldToScreen(fitted, { x: 0, y: 500 }).x).toBeCloseTo(40);
    expect(worldToScreen(fitted, { x: 2_000, y: 500 }).x).toBeCloseTo(760);
    expect(worldToScreen(fitted, { x: 0, y: 0 }).y).toBeGreaterThan(40);
  });

  test('fitBounds copes with an empty area and a tiny screen', () => {
    const point = { minX: 5, minY: 5, maxX: 5, maxY: 5 };
    expect(fitBounds(point, viewport, 40).zoom).toBe(MAX_ZOOM);
    expect(fitBounds(bounds, { width: 10, height: 10 }, 40).zoom).toBe(MIN_ZOOM);
  });
});
