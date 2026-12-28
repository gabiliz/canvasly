/**
 * Uses the whole engine, first drawing on the main thread and then in a worker, and measures what the
 * user would see. Open /bench.html in any browser, or run `pnpm bench` to do it in Chrome and save
 * the results.
 */
import type { BoardSettings } from '@canvasly/shared';
import { type Camera, screenToWorld, worldToScreen, zoomAt } from '../canvas/camera.ts';
import { createDemoScene } from '../canvas/demo-scene.ts';
import { BoardDocument } from '../canvas/document.ts';
import { boxCenter } from '../canvas/elements.ts';
import { CanvasEngine, type Rendering } from '../canvas/engine.ts';
import { distance, type Size } from '../canvas/geometry.ts';
import type { PaintTime } from '../canvas/painter.ts';
import { canPaintInWorker } from '../canvas/worker-painter.ts';
import { percentile } from './stats.ts';

/** Times are in milliseconds. */
export interface BenchResult {
  /** What was on the board and what happened. */
  readonly name: string;
  readonly rendering: Rendering;
  /** Frames drawn per second, on whichever thread draws. */
  readonly fps: number;
  /** Time between two drawn frames. */
  readonly frameP95: number;
  /** Time that the engine keeps the main thread busy in each frame. */
  readonly mainP50: number;
  readonly mainP95: number;
  /** Time to issue the canvas commands. Rasterizing happens later, outside JavaScript. */
  readonly drawP50: number;
  /** From asking for a frame until it was drawn. */
  readonly latencyP50: number;
  readonly latencyP95: number;
}

export interface DragResult extends BenchResult {
  /** Time to save the result when the pointer is released. */
  readonly release: number;
}

export interface BenchReport {
  /** Frames per second with nothing to draw, which is the most this display can show. */
  readonly refreshRate: number;
  readonly pixelRatio: number;
  readonly gpu: string;
  readonly views: readonly BenchResult[];
  readonly gestures: readonly DragResult[];
}

declare global {
  interface Window {
    benchReport?: BenchReport;
  }
}

const SIZE: Size = { width: 1280, height: 720 };
const CENTER = { x: SIZE.width / 2, y: SIZE.height / 2 };
const COUNTS = [1_000, 5_000, 10_000, 20_000];
/** The look that takes the most work: every outline is drawn twice, with a wobble. */
const SKETCH: Partial<BoardSettings> = { lines: 'sketch', corners: 'round' };
const WARMUP_MS = 500;
const MEASURE_MS = 2_000;

const nextFrame = window.requestAnimationFrame.bind(window);

/** Calls `onFrame` on every frame, until the time is over. */
function runFrames(duration: number, onFrame: (elapsed: number) => void) {
  return new Promise<void>((resolve) => {
    let start: number | null = null;
    const tick = (now: number) => {
      start ??= now;
      if (now - start >= duration) return resolve();
      onFrame(now - start);
      nextFrame(tick);
    };
    nextFrame(tick);
  });
}

/** The engine under test, and what it measured since `reset`. */
function start(elements: number, rendering: Rendering, look: Partial<BoardSettings> = {}) {
  const board = byId('board');
  const [scene, overlay] = [document.createElement('canvas'), document.createElement('canvas')];
  for (const canvas of [scene, overlay])
    canvas.style.cssText = 'position: absolute; inset: 0; width: 100%; height: 100%';
  board.replaceChildren(scene, overlay);
  // The pointer is simulated, so there is nothing to capture.
  overlay.setPointerCapture = () => {};

  const paints: (PaintTime & { at: number })[] = [];
  const busy: number[] = [];
  // Only the engine asks for frames this way. The benchmark's own work is not counted.
  window.requestAnimationFrame = (callback) =>
    nextFrame((now) => {
      const before = performance.now();
      callback(now);
      busy.push(performance.now() - before);
    });
  const engine = new CanvasEngine(
    new BoardDocument(createDemoScene(elements)),
    { root: overlay, scene, overlay },
    {
      rendering,
      onPaint: (time) => paints.push({ ...time, at: performance.now() }),
      onRenderingError: () => {
        throw new Error('The worker failed');
      },
    },
  );
  engine.changeSettings(look);
  let since = 0;
  return {
    engine,
    overlay,
    reset() {
      paints.length = 0;
      busy.length = 0;
      since = performance.now();
    },
    finish(name: string): BenchResult {
      const elapsed = performance.now() - since;
      const between = paints.slice(1).map(({ at }, index) => at - (paints[index]?.at ?? 0));
      const latencies = paints.map(({ latency }) => latency);
      return {
        name,
        rendering,
        fps: (1_000 * paints.length) / elapsed,
        frameP95: percentile(between, 95),
        mainP50: percentile(busy, 50),
        mainP95: percentile(busy, 95),
        drawP50: percentile(
          paints.map(({ draw }) => draw),
          50,
        ),
        latencyP50: percentile(latencies, 50),
        latencyP95: percentile(latencies, 95),
      };
    },
  };
}

/** A loop of panning and zooming around a starting view. */
function animate(base: Camera, elapsed: number): Camera {
  const angle = (elapsed / 2_000) * 2 * Math.PI;
  const zoomed = zoomAt(base, CENTER, base.zoom * (1 - 0.05 * (1 - Math.cos(angle))));
  return { ...zoomed, x: zoomed.x + (40 * Math.sin(angle)) / base.zoom };
}

async function measureView(
  elements: number,
  view: 'all' | '100%',
  rendering: Rendering,
  look?: Partial<BoardSettings>,
) {
  const { engine, reset, finish } = start(elements, rendering, look);
  if (view === 'all') engine.zoomToFit();
  const base = engine.store.getState().camera;
  const move = (elapsed: number) => {
    const camera = animate(base, elapsed);
    engine.showView({ ...screenToWorld(camera, CENTER), zoom: camera.zoom });
  };
  await runFrames(WARMUP_MS, move);
  reset();
  await runFrames(MEASURE_MS, (elapsed) => move(WARMUP_MS + elapsed));
  const result = finish(
    `${format(elements)}, ${view === 'all' ? 'all in view' : 'at 100%'}${look ? ', hand-drawn' : ''}`,
  );
  engine.destroy();
  return result;
}

type Drag = 'move one' | 'move all' | 'marquee';

async function measureDrag(
  drag: Drag,
  elements: number,
  rendering: Rendering,
): Promise<DragResult> {
  const { engine, overlay, reset, finish } = start(elements, rendering);
  if (drag !== 'move one') engine.zoomToFit();
  if (drag === 'move all') engine.selectAll();
  const { left, top } = overlay.getBoundingClientRect();
  const send = (type: string, x: number, y: number) =>
    overlay.dispatchEvent(new PointerEvent(type, { clientX: left + x, clientY: top + y }));
  const from = drag === 'marquee' ? { x: 1, y: 1 } : pointOnElement(engine);
  const reach = drag === 'marquee' ? { x: 1_270, y: 710 } : { x: 150, y: 100 };
  const move = (elapsed: number) => {
    const share = 0.6 + 0.4 * Math.sin(elapsed / 300);
    send('pointermove', from.x + reach.x * share, from.y + reach.y * share);
  };
  send('pointerdown', from.x, from.y);
  await runFrames(WARMUP_MS, move);
  reset();
  await runFrames(MEASURE_MS, (elapsed) => move(WARMUP_MS + elapsed));
  const result = finish(
    `${drag}, ${format(elements)} ${drag === 'move one' ? 'on the board' : 'in view'}`,
  );
  const before = performance.now();
  send('pointerup', from.x + reach.x, from.y + reach.y);
  const release = performance.now() - before;
  engine.destroy();
  return { ...result, release };
}

const format = (count: number) => count.toLocaleString('en');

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
  const [closest] = points.sort((a, b) => distance(a, CENTER) - distance(b, CENTER));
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
status.textContent = 'Measuring the refresh rate…';
let frames = 0;
await runFrames(1_000, () => {
  frames++;
});

const views: BenchResult[] = [];
const gestures: DragResult[] = [];
const renderings: Rendering[] = canPaintInWorker() ? ['main', 'worker'] : ['main'];
for (const view of ['all', '100%'] as const)
  for (const elements of COUNTS)
    for (const rendering of renderings) {
      status.textContent = `Measuring ${elements} elements, view: ${view}, ${rendering}…`;
      views.push(await measureView(elements, view, rendering));
    }
for (const elements of [5_000, 10_000])
  for (const rendering of renderings) {
    status.textContent = `Measuring ${elements} hand-drawn elements, ${rendering}…`;
    views.push(await measureView(elements, 'all', rendering, SKETCH));
  }
for (const drag of ['move one', 'move all', 'marquee'] as const)
  for (const rendering of renderings) {
    status.textContent = `Measuring ${drag}, ${rendering}…`;
    gestures.push(await measureDrag(drag, 5_000, rendering));
  }

window.benchReport = {
  refreshRate: frames,
  pixelRatio: window.devicePixelRatio,
  gpu: gpuName(),
  views,
  gestures,
};
byId('results').textContent = JSON.stringify(window.benchReport, null, 2);
status.textContent = 'Done.';
