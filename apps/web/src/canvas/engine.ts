import { type Camera, centerOn, fitBounds, panBy, screenToWorld, zoomAt } from './camera.ts';
import type { CanvasElement } from './elements.ts';
import { clamp, type Point, type Size } from './geometry.ts';
import { drawHighlight, drawScene, type Surface } from './renderer.ts';
import type { Scene } from './scene.ts';

const HIT_TOLERANCE = 4;
const FIT_PADDING = 40;
const LINE_HEIGHT = 16;
/** Mouse wheels send about 100 per notch and trackpad pinches less than 10. This evens them out. */
const MAX_ZOOM_DELTA = 25;

interface Layers {
  /** The elements. Redrawn when the camera moves. */
  readonly scene: HTMLCanvasElement;
  /** Hover feedback, on top. Redrawn on its own, so hovering never repaints the scene. */
  readonly overlay: HTMLCanvasElement;
}

/** Owns the camera, the input and the frame loop. It draws only when something changed. */
export class CanvasEngine {
  readonly #scene: Scene;
  readonly #layers: Layers;
  readonly #listeners = new Set<() => void>();
  readonly #abort = new AbortController();
  readonly #resizeObserver: ResizeObserver;
  #camera: Camera = { x: 0, y: 0, zoom: 1 };
  #size: Size = { width: 0, height: 0 };
  #frame = 0;
  #sceneDirty = true;
  #pointer: Point | null = null;
  #hovered: CanvasElement | null = null;
  #spaceHeld = false;
  #drag: { readonly pointerId: number; last: Point } | null = null;

  constructor(scene: Scene, layers: Layers) {
    this.#scene = scene;
    this.#layers = layers;
    this.#resizeObserver = new ResizeObserver(() => this.#resize());
    this.#resizeObserver.observe(layers.overlay);
    this.#resize();
    this.#listen();
  }

  /** Arrow functions, because React's `useSyncExternalStore` calls them without `this`. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly getCamera = (): Camera => this.#camera;

  /** Multiplies the zoom, around the center of the screen. */
  zoomBy(factor: number): void {
    this.#setCamera(zoomAt(this.#camera, this.#center(), this.#camera.zoom * factor));
  }

  resetZoom(): void {
    this.#setCamera(zoomAt(this.#camera, this.#center(), 1));
  }

  zoomToFit(): void {
    if (this.#scene.bounds) this.#setCamera(fitBounds(this.#scene.bounds, this.#size, FIT_PADDING));
  }

  destroy(): void {
    this.#abort.abort();
    this.#resizeObserver.disconnect();
    cancelAnimationFrame(this.#frame);
    this.#listeners.clear();
  }

  #center(): Point {
    return { x: this.#size.width / 2, y: this.#size.height / 2 };
  }

  #setCamera(camera: Camera): void {
    this.#camera = camera;
    this.#sceneDirty = true;
    this.#requestFrame();
    for (const listener of this.#listeners) listener();
  }

  #resize(): void {
    const { clientWidth: width, clientHeight: height } = this.#layers.overlay;
    const first = this.#size.width === 0 || this.#size.height === 0;
    this.#size = { width, height };
    // The first measured size decides the starting view. Later ones keep the camera where it is.
    if (first && this.#scene.bounds) this.#setCamera(centerOn(this.#scene.bounds, this.#size, 1));
    this.#sceneDirty = true;
    this.#requestFrame();
  }

  /** However many events arrive, there is at most one draw per frame. */
  #requestFrame(): void {
    if (this.#frame !== 0) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.#draw();
    });
  }

  #draw(): void {
    this.#updateHover();
    if (this.#sceneDirty) {
      this.#sceneDirty = false;
      const surface = this.#prepare(this.#layers.scene);
      if (surface) drawScene(surface, this.#scene, this.#camera);
    }
    const overlay = this.#prepare(this.#layers.overlay);
    if (overlay) {
      // Read on every draw, because the theme can change.
      const { color } = getComputedStyle(this.#layers.overlay);
      drawHighlight(overlay, this.#hovered, this.#camera, color);
    }
  }

  /** Matches the canvas to the screen's pixels. Resizing clears it, so only when needed. */
  #prepare(canvas: HTMLCanvasElement): Surface | null {
    const context = canvas.getContext('2d');
    if (!context) return null;
    const pixelRatio = window.devicePixelRatio;
    const width = Math.round(this.#size.width * pixelRatio);
    const height = Math.round(this.#size.height * pixelRatio);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    return { context, size: this.#size, pixelRatio };
  }

  #updateHover(): void {
    this.#hovered =
      this.#pointer && !this.#drag && !this.#spaceHeld
        ? this.#scene.hitTest(
            screenToWorld(this.#camera, this.#pointer),
            HIT_TOLERANCE / this.#camera.zoom,
          )
        : null;
    this.#layers.overlay.style.cursor = this.#drag ? 'grabbing' : this.#spaceHeld ? 'grab' : '';
  }

  #listen(): void {
    const { signal } = this.#abort;
    const target = this.#layers.overlay;

    // Not passive: without preventDefault the browser zooms the page or goes back in history.
    target.addEventListener('wheel', (event) => this.#onWheel(event), { signal, passive: false });

    target.addEventListener(
      'pointerdown',
      (event) => {
        const pans = event.button === 1 || (event.button === 0 && this.#spaceHeld);
        if (!pans || this.#drag) return;
        event.preventDefault();
        target.setPointerCapture(event.pointerId);
        this.#drag = { pointerId: event.pointerId, last: this.#toScreen(event) };
        this.#requestFrame();
      },
      { signal },
    );
    target.addEventListener(
      'pointermove',
      (event) => {
        const point = this.#toScreen(event);
        this.#pointer = point;
        if (this.#drag?.pointerId === event.pointerId) {
          const { last } = this.#drag;
          this.#drag.last = point;
          this.#setCamera(panBy(this.#camera, { x: point.x - last.x, y: point.y - last.y }));
        }
        this.#requestFrame();
      },
      { signal },
    );
    // Fires after pointerup and pointercancel too, so a drag cannot get stuck.
    target.addEventListener(
      'lostpointercapture',
      () => {
        this.#drag = null;
        this.#requestFrame();
      },
      { signal },
    );
    target.addEventListener(
      'pointerleave',
      () => {
        this.#pointer = null;
        this.#requestFrame();
      },
      { signal },
    );

    window.addEventListener(
      'keydown',
      (event) => {
        // On a focused control, space activates it.
        if (event.code !== 'Space' || isControl(event.target)) return;
        event.preventDefault();
        this.#setSpaceHeld(true);
      },
      { signal },
    );
    window.addEventListener(
      'keyup',
      (event) => {
        if (event.code === 'Space') this.#setSpaceHeld(false);
      },
      { signal },
    );
    // The keyup goes to another window if the user switches while holding space.
    window.addEventListener('blur', () => this.#setSpaceHeld(false), { signal });
  }

  #setSpaceHeld(held: boolean): void {
    if (this.#spaceHeld === held) return;
    this.#spaceHeld = held;
    this.#requestFrame();
  }

  #onWheel(event: WheelEvent): void {
    event.preventDefault();
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? LINE_HEIGHT
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? this.#size.height
          : 1;
    const deltaX = event.deltaX * unit;
    const deltaY = event.deltaY * unit;
    // Browsers report a trackpad pinch as a wheel event with ctrlKey set.
    if (event.ctrlKey || event.metaKey) {
      const factor = Math.exp(-clamp(deltaY, -MAX_ZOOM_DELTA, MAX_ZOOM_DELTA) * 0.01);
      this.#setCamera(zoomAt(this.#camera, this.#toScreen(event), this.#camera.zoom * factor));
    } else {
      this.#setCamera(panBy(this.#camera, { x: -deltaX, y: -deltaY }));
    }
  }

  #toScreen(event: MouseEvent): Point {
    const { left, top } = this.#layers.overlay.getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  }
}

function isControl(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('button, a, input, textarea, select, [contenteditable]') !== null
  );
}
