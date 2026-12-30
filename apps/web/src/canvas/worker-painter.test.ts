import type { CanvasElement } from '@canvasly/shared';
import { expect, test, vi } from 'vitest';
import { ellipse, rectangle } from '../test-elements.ts';
import type { Frame } from './painter.ts';
import { type PaintRequest, WorkerPainter } from './worker-painter.ts';

const style = {
  textColor: '#000',
  gridColor: '#000',
  gridMajor: false,
  look: { sketch: false, radius: 0, codeRadius: 0 },
};
const frame = (x: number, overrides: Partial<Frame> = {}): Frame => ({
  size: { width: 800, height: 600 },
  pixelRatio: 1,
  camera: { x, y: 0, zoom: 1 },
  scene: null,
  overlay: {
    highlighted: null,
    selected: new Set(),
    frame: null,
    handles: [],
    point: null,
    marquee: null,
    guides: [],
    style: {
      accent: '',
      guide: '',
      handleFill: '',
      look: { sketch: false, radius: 0, codeRadius: 0 },
    },
  },
  ...overrides,
});
const elementsFrame = {
  style,
  grid: false,
  editingId: null,
  font: 'sans' as const,
  sansFont: 'Inter',
};

function setup() {
  const worker = {
    postMessage: vi.fn<(request: PaintRequest, transfer: unknown[]) => void>(),
    terminate: vi.fn(),
    onmessage: null as ((event: { data: unknown }) => void) | null,
    onerror: null as (() => void) | null,
  };
  const canvas = () => ({ transferControlToOffscreen: () => ({}) }) as HTMLCanvasElement;
  const onPaint = vi.fn();
  const onError = vi.fn();
  const painter = new WorkerPainter(
    { scene: canvas(), overlay: canvas() },
    { onPaint, onError },
    worker as unknown as Worker,
  );
  const requests = () => worker.postMessage.mock.calls.map(([request]) => request);
  const answer = () => worker.onmessage?.({ data: { draw: 2 } });
  return { answer, onError, onPaint, painter, requests, worker };
}

const ids = (elements: readonly CanvasElement[] = []) => elements.map(({ id }) => id);

test('sends one frame at a time, and then only the newest', () => {
  const { answer, painter, requests } = setup();
  for (const x of [1, 2, 3]) painter.draw(frame(x));
  expect(requests()).toHaveLength(1);
  answer();
  expect(requests().map((request) => request.frame.camera.x)).toEqual([1, 3]);
  answer();
  expect(requests()).toHaveLength(2);
});

test('a skipped frame loses neither its changes nor the look of the elements', () => {
  const { answer, painter, requests } = setup();
  painter.draw(frame(0));
  painter.apply([rectangle, ellipse], []);
  painter.draw(frame(1, { scene: elementsFrame }));
  painter.apply([{ ...rectangle, x: 50 }], [ellipse.id]);
  painter.draw(frame(2));
  answer();
  const last = requests().at(-1);
  expect(last?.changed).toEqual([{ ...rectangle, x: 50 }]);
  expect(last?.removed).toEqual([ellipse.id]);
  expect(last?.frame.scene).toEqual(elementsFrame);
});

test('an element that is removed and comes back is there', () => {
  const { painter, requests } = setup();
  painter.apply([], [rectangle.id]);
  painter.apply([rectangle], []);
  painter.draw(frame(0));
  // The scene removes first and adds after.
  expect(ids(requests()[0]?.changed)).toEqual([rectangle.id]);
});

test('sends the canvases once, and the selection only when it changes', () => {
  const { answer, painter, requests, worker } = setup();
  const selected = new Set([rectangle.id]);
  const { overlay } = frame(0);
  for (const next of [selected, selected, new Set<string>()]) {
    painter.draw(frame(0, { overlay: { ...overlay, selected: next } }));
    answer();
  }
  expect(requests().map((request) => 'canvases' in request)).toEqual([true, false, false]);
  expect(worker.postMessage.mock.calls.map(([, transfer]) => transfer.length)).toEqual([2, 0, 0]);
  expect(requests().map((request) => request.frame.overlay.selected?.size)).toEqual([
    1,
    undefined,
    0,
  ]);
});

test('says how long a frame took, and when the worker fails', () => {
  const { answer, onError, onPaint, painter, worker } = setup();
  painter.draw(frame(0));
  answer();
  expect(onPaint).toHaveBeenCalledWith({ draw: 2, latency: expect.any(Number) });
  worker.onerror?.();
  expect(onError).toHaveBeenCalledOnce();
});
