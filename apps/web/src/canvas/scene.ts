import type { CanvasElement } from '@canvasly/shared';
import RBush from 'rbush';
import { resolveArrow } from './bindings.ts';
import { elementBounds, hitsElement } from './elements.ts';
import { type Bounds, expandBounds, type Point, unionBounds } from './geometry.ts';

interface Entry extends Bounds {
  readonly element: CanvasElement;
}

/** Above this share of changed elements, rebuilding the index is faster than updating it. */
const REBUILD_SHARE = 0.25;

/**
 * What is on screen: the document's elements plus the preview of the current gesture. It keeps a
 * spatial index over their bounds, and the ends of attached arrows up to date.
 */
export class Scene {
  /** Elements as they were given. */
  readonly #sources = new Map<string, CanvasElement>();
  /** The same elements with their arrows resolved, in the index. */
  readonly #entries = new Map<string, Entry>();
  readonly #index = new RBush<Entry>();
  /** Arrows attached to each element. */
  readonly #arrows = new Map<string, Set<string>>();

  constructor(elements: Iterable<CanvasElement> = []) {
    this.apply(elements);
  }

  get size(): number {
    return this.#entries.size;
  }

  /** Box around every element, or `null` when the scene is empty. */
  get bounds(): Bounds | null {
    return unionBounds(this.#entries.values());
  }

  get topZ(): number {
    let top = 0;
    for (const { element } of this.#entries.values()) top = Math.max(top, element.z);
    return top;
  }

  ids(): Iterable<string> {
    return this.#entries.keys();
  }

  get(id: string): CanvasElement | undefined {
    return this.#entries.get(id)?.element;
  }

  apply(changed: Iterable<CanvasElement>, removed: Iterable<string> = []): void {
    const touched = new Set<string>();
    for (const id of removed) {
      this.#unlink(id);
      this.#sources.delete(id);
      touched.add(id);
    }
    for (const element of changed) {
      this.#unlink(element.id);
      this.#sources.set(element.id, element);
      this.#link(element);
      touched.add(element.id);
    }
    for (const id of [...touched]) {
      for (const arrow of this.#arrows.get(id) ?? []) touched.add(arrow);
    }

    const rebuild = touched.size > this.#entries.size * REBUILD_SHARE;
    for (const id of touched) {
      const old = this.#entries.get(id);
      if (old && !rebuild) this.#index.remove(old);
      const source = this.#sources.get(id);
      if (!source) {
        this.#entries.delete(id);
        continue;
      }
      const element =
        source.type === 'arrow'
          ? resolveArrow(source, (target) => this.#sources.get(target))
          : source;
      const entry = { ...elementBounds(element), element };
      this.#entries.set(id, entry);
      if (!rebuild) this.#index.insert(entry);
    }
    if (rebuild) this.#index.clear().load([...this.#entries.values()]);
  }

  /** Elements whose bounds touch the area, in paint order. */
  query(area: Bounds): CanvasElement[] {
    return this.#index
      .search(area)
      .map((entry) => entry.element)
      .sort(comparePaintOrder);
  }

  /** The topmost element at a world point, among the ones that `accept` allows. */
  hitTest(
    point: Point,
    tolerance = 0,
    accept: (element: CanvasElement) => boolean = () => true,
  ): CanvasElement | null {
    const area = expandBounds(
      { minX: point.x, minY: point.y, maxX: point.x, maxY: point.y },
      tolerance,
    );
    let top: CanvasElement | null = null;
    for (const { element } of this.#index.search(area)) {
      if (
        (!top || comparePaintOrder(element, top) > 0) &&
        accept(element) &&
        hitsElement(element, point, tolerance)
      )
        top = element;
    }
    return top;
  }

  #link(element: CanvasElement): void {
    if (element.type !== 'arrow') return;
    for (const target of [element.startBinding, element.endBinding]) {
      if (target === null) continue;
      const arrows = this.#arrows.get(target) ?? new Set();
      this.#arrows.set(target, arrows.add(element.id));
    }
  }

  #unlink(id: string): void {
    const element = this.#sources.get(id);
    if (element?.type !== 'arrow') return;
    for (const target of [element.startBinding, element.endBinding]) {
      if (target !== null) this.#arrows.get(target)?.delete(id);
    }
  }
}

export function comparePaintOrder(a: CanvasElement, b: CanvasElement): number {
  return a.z - b.z || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
