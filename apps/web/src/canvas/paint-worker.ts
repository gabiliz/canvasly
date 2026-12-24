/** The other side of `WorkerPainter`. */
import { type Canvases, paint } from './painter.ts';
import { Scene } from './scene.ts';
import { createMeasureText, type MeasureText } from './text.ts';
import type { PaintAnswer, PaintRequest } from './worker-painter.ts';

const scene = new Scene();
let canvases: Canvases<OffscreenCanvas>;
let measure: MeasureText = () => 0;
let fontFamily = '';
let selected: ReadonlySet<string> = new Set();

self.onmessage = ({ data }: MessageEvent<PaintRequest>) => {
  if (data.canvases) canvases = data.canvases;
  scene.apply(data.changed, data.removed);
  const { frame } = data;
  selected = frame.overlay.selected ?? selected;
  if (frame.scene && frame.scene.style.fontFamily !== fontFamily) {
    fontFamily = frame.scene.style.fontFamily;
    measure = createMeasureText(fontFamily);
  }
  const start = performance.now();
  paint(canvases, scene, { ...frame, overlay: { ...frame.overlay, selected } }, measure);
  self.postMessage({ draw: performance.now() - start } satisfies PaintAnswer);
};
