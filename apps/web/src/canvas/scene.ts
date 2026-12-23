import RBush from 'rbush';
import { type CanvasElement, elementBounds, hitsElement } from './elements.ts';
import { type Bounds, expandBounds, type Point } from './geometry.ts';

interface Entry extends Bounds {
  readonly element: CanvasElement;
  /** Position in the paint order. The R-tree returns entries in no useful order. */
  readonly order: number;
}

/** The elements in paint order (last on top), with a spatial index over their bounds. */
export class Scene {
  readonly elements: readonly CanvasElement[];
  /** Box around every element, or `null` when the scene is empty. */
  readonly bounds: Bounds | null;
  readonly #index = new RBush<Entry>();

  constructor(elements: readonly CanvasElement[]) {
    this.elements = elements;
    const entries = elements.map((element, order) => ({
      ...elementBounds(element),
      element,
      order,
    }));
    this.#index.load(entries);
    this.bounds = entries.length === 0 ? null : union(entries);
  }

  /** Elements whose bounds touch the area, in paint order. */
  query(area: Bounds): CanvasElement[] {
    return this.#index
      .search(area)
      .sort((a, b) => a.order - b.order)
      .map((entry) => entry.element);
  }

  /** The topmost element at a world point. */
  hitTest(point: Point, tolerance = 0): CanvasElement | null {
    const area = expandBounds(
      { minX: point.x, minY: point.y, maxX: point.x, maxY: point.y },
      tolerance,
    );
    let top: Entry | null = null;
    for (const entry of this.#index.search(area)) {
      if ((!top || entry.order > top.order) && hitsElement(entry.element, point, tolerance))
        top = entry;
    }
    return top?.element ?? null;
  }
}

function union(all: readonly Bounds[]): Bounds {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const bounds of all) {
    minX = Math.min(minX, bounds.minX);
    minY = Math.min(minY, bounds.minY);
    maxX = Math.max(maxX, bounds.maxX);
    maxY = Math.max(maxY, bounds.maxY);
  }
  return { minX, minY, maxX, maxY };
}
