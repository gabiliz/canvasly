/** The other side of `WorkerPainter`. */
import { needsCode, prepareCode } from './code.ts';
import { type FontName, isLoaded, loadFont } from './fonts.ts';
import { type Canvases, type Frame, paint, type SceneFrame } from './painter.ts';
import { Scene } from './scene.ts';
import { type BoardFont, createBoardFont } from './text.ts';
import type { PaintAnswer, PaintRequest } from './worker-painter.ts';

const scene = new Scene();
let canvases: Canvases<OffscreenCanvas>;
let fontName: FontName | null = null;
let font: BoardFont = createBoardFont('sans', 'sans-serif');
let selected: ReadonlySet<string> = new Set();
/** The last frame, with the last look of the elements, to draw it again when a font arrives. */
let last: Frame | null = null;

self.onmessage = ({ data }: MessageEvent<PaintRequest>) => {
  if (data.canvases) canvases = data.canvases;
  scene.apply(data.changed, data.removed);
  if (needsCode(data.changed)) void prepareCode().then(paintAgain);
  const { frame } = data;
  selected = frame.overlay.selected ?? selected;
  if (frame.scene && frame.scene.font !== fontName) changeFont(frame.scene);
  const start = performance.now();
  const complete = { ...frame, overlay: { ...frame.overlay, selected } };
  paint(canvases, scene, complete, font);
  last = { ...complete, scene: frame.scene ?? last?.scene ?? null };
  self.postMessage({ draw: performance.now() - start } satisfies PaintAnswer);
};

function changeFont({ font: name, sansFont }: SceneFrame): void {
  fontName = name;
  setFont(createBoardFont(name, sansFont));
  if (isLoaded(name)) return;
  void loadFont(name).then(() => {
    // Another one can have been chosen meanwhile.
    if (fontName !== name) return;
    setFont(createBoardFont(name, sansFont));
    paintAgain();
  });
}

function setFont(next: BoardFont): void {
  font = next;
  scene.setMeasure(next.measure);
}

function paintAgain(): void {
  if (last) paint(canvases, scene, last, font);
}
