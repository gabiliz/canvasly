import type { CanvasElement } from '@canvasly/shared';
import type { Canvases, Frame, OverlayFrame, Painter, PaintTime } from './painter.ts';

/** The first message has the canvases, and every message has a frame. */
export interface PaintRequest {
  readonly canvases?: Canvases<OffscreenCanvas>;
  /** What changed in the scene since the last message. */
  readonly changed: readonly CanvasElement[];
  readonly removed: readonly string[];
  readonly frame: Omit<Frame, 'overlay'> & {
    /** Without `selected` when it is the same as before, because it can have thousands of ids. */
    readonly overlay: Omit<OverlayFrame, 'selected'> & Partial<Pick<OverlayFrame, 'selected'>>;
  };
}

/** The answer when a frame is drawn: how long it took. */
export type PaintAnswer = Pick<PaintTime, 'draw'>;

export const canPaintInWorker = (): boolean =>
  typeof Worker !== 'undefined' &&
  typeof OffscreenCanvas !== 'undefined' &&
  'transferControlToOffscreen' in HTMLCanvasElement.prototype;

const createWorker = () =>
  new Worker(new URL('./paint-worker.ts', import.meta.url), { type: 'module' });

interface Options {
  readonly onPaint?: ((time: PaintTime) => void) | undefined;
  /** The worker does not work, so nothing is on screen. The canvases cannot be used again. */
  readonly onError: () => void;
}

/**
 * Draws in a worker, which has its own copy of the scene.
 *
 * There is at most one frame on its way. What comes meanwhile is merged into the next one, so a slow
 * worker skips frames instead of falling further and further behind the pointer.
 */
export class WorkerPainter implements Painter {
  readonly #worker: Worker;
  readonly #options: Options;
  #canvases: Canvases<OffscreenCanvas> | null;
  readonly #changed = new Map<string, CanvasElement>();
  readonly #removed = new Set<string>();
  #selected: ReadonlySet<string> | null = null;
  #waiting: Frame | null = null;
  #waitingSince = 0;
  #sentAt: number | null = null;

  constructor(canvases: Canvases, options: Options, worker = createWorker()) {
    this.#options = options;
    this.#worker = worker;
    this.#canvases = {
      scene: canvases.scene.transferControlToOffscreen(),
      overlay: canvases.overlay.transferControlToOffscreen(),
    };
    worker.onmessage = ({ data }: MessageEvent<PaintAnswer>) => this.#onDrawn(data);
    worker.onerror = () => options.onError();
  }

  apply(changed: Iterable<CanvasElement>, removed: Iterable<string>): void {
    for (const id of removed) {
      this.#changed.delete(id);
      this.#removed.add(id);
    }
    for (const element of changed) this.#changed.set(element.id, element);
  }

  draw(frame: Frame): void {
    // A frame that was never sent may be the one that had the new look of the elements.
    this.#waiting = { ...frame, scene: frame.scene ?? this.#waiting?.scene ?? null };
    this.#waitingSince = performance.now();
    if (this.#sentAt === null) this.#send(this.#waiting);
  }

  destroy(): void {
    this.#worker.terminate();
  }

  #onDrawn({ draw }: PaintAnswer): void {
    const latency = performance.now() - (this.#sentAt ?? 0);
    this.#sentAt = null;
    this.#options.onPaint?.({ draw, latency });
    if (this.#waiting) this.#send(this.#waiting);
  }

  #send(frame: Frame): void {
    const { selected, ...overlay } = frame.overlay;
    const request: PaintRequest = {
      ...(this.#canvases && { canvases: this.#canvases }),
      changed: [...this.#changed.values()],
      removed: [...this.#removed],
      frame: {
        ...frame,
        overlay: { ...overlay, ...(selected !== this.#selected && { selected }) },
      },
    };
    this.#worker.postMessage(
      request,
      this.#canvases ? [this.#canvases.scene, this.#canvases.overlay] : [],
    );
    this.#canvases = null;
    this.#changed.clear();
    this.#removed.clear();
    this.#selected = selected;
    this.#waiting = null;
    this.#sentAt = this.#waitingSince;
  }
}
