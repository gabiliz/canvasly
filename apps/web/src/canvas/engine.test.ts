import { expect, onTestFinished, test, vi } from 'vitest';
import { stubCanvas } from '../test-canvas.ts';
import { screenToWorld } from './camera.ts';
import type { CanvasElement } from './elements.ts';
import { CanvasEngine } from './engine.ts';
import { Scene } from './scene.ts';

const square = (id: string, x: number): CanvasElement => ({
  id,
  type: 'rectangle',
  x,
  y: 0,
  width: 100,
  height: 100,
  fill: '#fff',
  stroke: '#000',
});

function setup() {
  const context = stubCanvas({ width: 800, height: 600 });
  const overlay = document.createElement('canvas');
  const layers = { scene: document.createElement('canvas'), overlay };
  // Centered on x = 5050, so at 100% only the middle square is in view.
  const scene = new Scene([square('left', 0), square('middle', 5_000), square('right', 10_000)]);
  const engine = new CanvasEngine(scene, layers);
  onTestFinished(() => engine.destroy());
  return { context, engine, overlay };
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

test('starts centered at 100% and draws only what is in view', async () => {
  const { context, engine } = setup();
  await nextFrame();
  expect(engine.getCamera()).toEqual({ x: 4_650, y: -250, zoom: 1 });
  expect(context.fill).toHaveBeenCalledTimes(1);

  context.fill.mockClear();
  engine.zoomToFit();
  await nextFrame();
  expect(context.fill).toHaveBeenCalledTimes(3);
});

test('the wheel pans, and does not scroll the page', () => {
  const { engine, overlay } = setup();
  const event = new WheelEvent('wheel', { deltaX: 30, deltaY: 50, cancelable: true });
  overlay.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(engine.getCamera()).toEqual({ x: 4_680, y: -200, zoom: 1 });
});

test.each(['ctrlKey', 'metaKey'])('the wheel with %s zooms around the cursor', (modifier) => {
  const { engine, overlay } = setup();
  const cursor = { x: 200, y: 100 };
  const before = screenToWorld(engine.getCamera(), cursor);
  overlay.dispatchEvent(
    new WheelEvent('wheel', { deltaY: -10, clientX: 200, clientY: 100, [modifier]: true }),
  );
  expect(engine.getCamera().zoom).toBeCloseTo(Math.exp(0.1));
  const after = screenToWorld(engine.getCamera(), cursor);
  expect(after.x).toBeCloseTo(before.x);
  expect(after.y).toBeCloseTo(before.y);
});

test('dragging pans only while space is held', () => {
  const { engine, overlay } = setup();
  const drag = () => {
    overlay.dispatchEvent(new PointerEvent('pointerdown', { clientX: 100, clientY: 100 }));
    overlay.dispatchEvent(new PointerEvent('pointermove', { clientX: 140, clientY: 90 }));
    overlay.dispatchEvent(new PointerEvent('lostpointercapture'));
  };
  drag();
  expect(engine.getCamera().x).toBe(4_650);

  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
  drag();
  expect(engine.getCamera()).toEqual({ x: 4_610, y: -240, zoom: 1 });
});

test('space on a focused button does not start a pan', () => {
  setup();
  const button = document.body.appendChild(document.createElement('button'));
  onTestFinished(() => button.remove());
  const event = new KeyboardEvent('keydown', { code: 'Space', bubbles: true, cancelable: true });
  button.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
});

test('hovering draws the outline without redrawing the scene', async () => {
  const { context, overlay } = setup();
  await nextFrame();
  context.fill.mockClear();
  context.stroke.mockClear();
  overlay.dispatchEvent(new PointerEvent('pointermove', { clientX: 400, clientY: 300 }));
  await nextFrame();
  expect(context.fill).not.toHaveBeenCalled();
  expect(context.stroke).toHaveBeenCalledTimes(1);
});

test('stops listening after destroy', () => {
  const { engine, overlay } = setup();
  const listener = vi.fn();
  engine.subscribe(listener);
  engine.destroy();
  overlay.dispatchEvent(new WheelEvent('wheel', { deltaY: 50 }));
  expect(listener).not.toHaveBeenCalled();
});
