import { createStore, type StoreApi } from 'zustand/vanilla';
import { MAX_ZOOM, MIN_ZOOM } from '../canvas/camera.ts';
import type { CanvasEngine, View } from '../canvas/engine.ts';
import { clamp } from '../canvas/geometry.ts';
import { ease } from './easing.ts';
import type { Person, Presence } from './presence.ts';

/** In screen pixels, and as a share of the zoom. */
const CLOSE_ENOUGH = 0.25;
const ZOOM_CLOSE_ENOUGH = 0.001;

/**
 * Shows what someone else is looking at, and tells the others where this user is and
 * points.
 *
 * When two people follow each other, answering every view with a slightly different one would never
 * end. So while following, the view sent to the others is exactly the one received, and a view that
 * comes back to the person it started from goes no further.
 */
export class Following {
  readonly person: StoreApi<Person | null>;
  readonly #engine: CanvasEngine;
  readonly #presence: Presence;
  readonly #unsubscribe: readonly (() => void)[];
  /** What this user chose to look at before following. */
  #own: View;
  #target: View | null = null;
  #published: View;
  #moving = false;
  #frame = 0;
  #lastFrame: number | null = null;

  constructor(engine: CanvasEngine, presence: Presence) {
    this.#engine = engine;
    this.#presence = presence;
    this.person = createStore<Person | null>(() => null);
    this.#own = engine.view;
    this.#published = engine.view;
    this.#unsubscribe = [
      presence.subscribe(() => this.#update()),
      engine.onPointerMove(() => this.#publish()),
      engine.laser.subscribe(() => this.#publish()),
      engine.store.subscribe((state, before) => {
        if (state.camera === before.camera && state.size === before.size) return;
        if (state.camera !== before.camera && !this.#moving) this.stop();
        // A new size keeps the camera, and following continues from the new middle.
        if (state.size !== before.size && this.#target) this.#requestFrame();
        if (!this.#target) this.#published = engine.view;
        this.#publish();
      }),
    ];
    this.#publish();
  }

  destroy(): void {
    for (const unsubscribe of this.#unsubscribe) unsubscribe();
    cancelAnimationFrame(this.#frame);
  }

  follow(person: Person): void {
    if (person.isSelf) return;
    if (!this.#target) this.#own = this.#engine.view;
    this.person.setState(person, true);
    this.#update();
  }

  stop(): void {
    if (!this.person.getState()) return;
    this.#target = null;
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.person.setState(null, true);
    this.#published = this.#engine.view;
    this.#publish();
  }

  #update(): void {
    const person = this.person.getState();
    if (!person) return;
    const view = this.#presence.viewOf(person.id);
    if (!view) {
      this.stop();
      return;
    }
    if (this.#target && isSameView(view, this.#target)) return;
    this.#target = view;
    this.#requestFrame();
    if (isSameView(view, this.#own)) return;
    this.#published = view;
    this.#publish();
  }

  #publish(): void {
    const { laser, pointer } = this.#engine;
    this.#presence.publish({ cursor: pointer, view: this.#published, laser: laser.points });
  }

  #requestFrame(): void {
    if (this.#frame !== 0) return;
    this.#lastFrame = null;
    this.#frame = requestAnimationFrame((now) => this.#step(now));
  }

  #step(now: number): void {
    this.#frame = 0;
    if (!this.#target) return;
    const target = { ...this.#target, zoom: clamp(this.#target.zoom, MIN_ZOOM, MAX_ZOOM) };
    const elapsed = now - (this.#lastFrame ?? now);
    this.#lastFrame = now;
    const { x, y, zoom } = this.#engine.view;
    const next = {
      x: ease(x, target.x, elapsed),
      y: ease(y, target.y, elapsed),
      zoom: ease(zoom, target.zoom, elapsed),
    };
    const arrived =
      matchMedia('(prefers-reduced-motion: reduce)').matches ||
      (Math.hypot(next.x - target.x, next.y - target.y) * target.zoom < CLOSE_ENOUGH &&
        Math.abs(next.zoom / target.zoom - 1) < ZOOM_CLOSE_ENOUGH);
    this.#moving = true;
    this.#engine.showView(arrived ? target : next);
    this.#moving = false;
    if (!arrived) this.#frame = requestAnimationFrame((time) => this.#step(time));
  }
}

function isSameView(a: View, b: View): boolean {
  return a.x === b.x && a.y === b.y && a.zoom === b.zoom;
}
