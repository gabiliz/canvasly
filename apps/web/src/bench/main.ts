/**
 * Moves the camera on every frame and measures what the user would see. Open /bench.html in any
 * browser, or run `pnpm bench` to do it in Chrome and save the results.
 */
import { type Camera, centerOn, fitBounds, worldToScreen, zoomAt } from '../canvas/camera.ts';
import { createDemoScene } from '../canvas/demo-scene.ts';
import { BoardDocument } from '../canvas/document.ts';
import { boxCenter } from '../canvas/elements.ts';
import { CanvasEngine } from '../canvas/engine.ts';
import { distance, type Size } from '../canvas/geometry.ts';
import { drawScene, type SceneStyle, type Surface } from '../canvas/renderer.ts';
import { Scene } from '../canvas/scene.ts';
import { mean, percentile } from './stats.ts';

export interface BenchResult {
  readonly elements: number;
  readonly view: 'everything' | '100%';
  /** Elements drawn per frame, on average. */
  readonly drawn: number;
  readonly fps: number;
  /** Time between frames, in milliseconds. */
  readonly frameP50: number;
  readonly frameP95: number;
  /** Time in `drawScene`, in milliseconds. Rasterizing happens later, outside JavaScript. */
  readonly drawP50: number;
  readonly drawP95: number;
}

export interface GestureResult {
  readonly gesture: string;
  readonly fps: number;
  readonly frameP50: number;
  readonly frameP95: number;
  /** Time to save the result when the pointer is released, in milliseconds. */
  readonly release: number;
}

export interface BenchReport {
  /** Frames per second with nothing to draw, which is the most this display can show. */
  readonly refreshRate: number;
  readonly pixelRatio: number;
  readonly gpu: string;
  readonly results: readonly BenchResult[];
  readonly gestures: readonly GestureResult[];
}

declare global {
  interface Window {
    benchReport?: BenchReport;
  }
}

const SIZE: Size = { width: 1280, height: 720 };
/** The scene has no text, so only the shapes' own colors matter. */
const STYLE: SceneStyle = {
  fontFamily: 'sans-serif',
  textColor: '#000000',
  gridColor: '#000000',
  measure: () => 0,
};
const COUNTS = [1_000, 5_000, 10_000];
const WARMUP_MS = 500;
const MEASURE_MS = 4_000;

/** Calls `onFrame` on every frame and returns the time between the frames after the warm-up. */
function runFrames(duration: number, onFrame: (elapsed: number, warm: boolean) => void) {
  return new Promise<number[]>((resolve) => {
    const intervals: number[] = [];
    let start: number | null = null;
    let previous: number | null = null;
    const tick = (now: number) => {
      start ??= now;
      const elapsed = now - start;
      const warm = elapsed >= WARMUP_MS;
      if (warm && previous !== null) intervals.push(now - previous);
      if (warm) previous = now;
      if (elapsed >= WARMUP_MS + duration) return resolve(intervals);
      onFrame(elapsed, warm);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/** A loop of panning and zooming around a starting view. */
function animate(base: Camera, elapsed: number): Camera {
  const angle = (elapsed / 2_000) * 2 * Math.PI;
  const center = { x: SIZE.width / 2, y: SIZE.height / 2 };
  const zoomed = zoomAt(base, center, base.zoom * (1 - 0.05 * (1 - Math.cos(angle))));
  return { ...zoomed, x: zoomed.x + (40 * Math.sin(angle)) / base.zoom };
}

async function measure(
  surface: Surface,
  elements: number,
  view: BenchResult['view'],
): Promise<BenchResult> {
  const scene = new Scene(createDemoScene(elements));
  if (!scene.bounds) throw new Error('The scene is empty');
  const base =
    view === 'everything' ? fitBounds(scene.bounds, SIZE, 60) : centerOn(scene.bounds, SIZE, 1);
  const drawTimes: number[] = [];
  const drawn: number[] = [];
  const intervals = await runFrames(MEASURE_MS, (elapsed, warm) => {
    const camera = animate(base, elapsed);
    const before = performance.now();
    const count = drawScene(surface, scene, camera, STYLE);
    if (!warm) return;
    drawTimes.push(performance.now() - before);
    drawn.push(count);
  });
  return {
    elements,
    view,
    drawn: Math.round(mean(drawn)),
    fps: 1_000 / mean(intervals),
    frameP50: percentile(intervals, 50),
    frameP95: percentile(intervals, 95),
    drawP50: percentile(drawTimes, 50),
    drawP95: percentile(drawTimes, 95),
  };
}

/** Drags with the whole engine: input, state machine, preview, both canvases and the document. */
async function measureGesture(gesture: string, count: number, fit: boolean, all: boolean) {
  const overlay = byId<HTMLCanvasElement>('overlay');
  // The pointer is simulated, so there is nothing to capture.
  overlay.setPointerCapture = () => {};
  const engine = new CanvasEngine(new BoardDocument(createDemoScene(count)), {
    root: overlay,
    scene: canvas,
    overlay,
  });
  if (fit) engine.zoomToFit();
  if (all) engine.selectAll();
  const { left, top } = overlay.getBoundingClientRect();
  const send = (type: string, x: number, y: number) =>
    overlay.dispatchEvent(new PointerEvent(type, { clientX: left + x, clientY: top + y }));
  const start = gesture === 'marquee' ? { x: 1, y: 1 } : pointOnElement(engine);
  const reach = gesture === 'marquee' ? { x: 1_270, y: 710 } : { x: 150, y: 100 };
  send('pointerdown', start.x, start.y);
  const intervals = await runFrames(MEASURE_MS / 2, (elapsed) => {
    const share = 0.6 + 0.4 * Math.sin(elapsed / 300);
    send('pointermove', start.x + reach.x * share, start.y + reach.y * share);
  });
  const before = performance.now();
  send('pointerup', start.x + reach.x, start.y + reach.y);
  const release = performance.now() - before;
  engine.destroy();
  return {
    gesture: `${gesture}, ${count.toLocaleString('en')} elements ${fit ? 'in view' : 'on the board'}`,
    fps: 1_000 / mean(intervals),
    frameP50: percentile(intervals, 50),
    frameP95: percentile(intervals, 95),
    release,
  };
}

/** The middle of an element that is on screen, in canvas pixels. */
function pointOnElement(engine: CanvasEngine) {
  const { camera } = engine.store.getState();
  engine.setTool('select');
  const before = engine.selectedElements;
  if (before.length === 0) engine.selectAll();
  const points = engine.selectedElements.flatMap((element) =>
    element.type === 'rectangle' ? [worldToScreen(camera, boxCenter(element))] : [],
  );
  if (before.length === 0) engine.cancel();
  const center = { x: SIZE.width / 2, y: SIZE.height / 2 };
  const [closest] = points.sort((a, b) => distance(a, center) - distance(b, center));
  if (!closest) throw new Error('No rectangle on the board');
  return closest;
}

function gpuName(): string {
  const gl = document.createElement('canvas').getContext('webgl');
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  return gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'unknown';
}

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element as T;
}

const status = byId('status');
const canvas = byId<HTMLCanvasElement>('canvas');
const pixelRatio = window.devicePixelRatio;
canvas.width = SIZE.width * pixelRatio;
canvas.height = SIZE.height * pixelRatio;
const context = canvas.getContext('2d');
if (!context) throw new Error('Canvas 2D is not available');
const surface: Surface = { context, size: SIZE, pixelRatio };

status.textContent = 'Measuring the refresh rate…';
const refreshRate = 1_000 / mean(await runFrames(1_000, () => {}));
const results: BenchResult[] = [];
for (const view of ['everything', '100%'] as const) {
  for (const elements of COUNTS) {
    status.textContent = `Measuring ${elements} elements, view: ${view}…`;
    results.push(await measure(surface, elements, view));
  }
}
status.textContent = 'Measuring gestures…';
const gestures = [
  await measureGesture('move one', 5_000, false, false),
  await measureGesture('move all', 5_000, true, true),
  await measureGesture('marquee', 5_000, true, false),
];
window.benchReport = { refreshRate, pixelRatio, gpu: gpuName(), results, gestures };
byId('results').textContent = JSON.stringify(window.benchReport, null, 2);
status.textContent = 'Done.';
