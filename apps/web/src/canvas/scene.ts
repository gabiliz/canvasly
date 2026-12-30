import type { CanvasElement } from '@canvasly/shared';
import RBush from 'rbush';
import { arrowLabel, boundsWithText } from './arrow-label.ts';
import { resolveArrow } from './bindings.ts';
import {
  boxCenter,
  FRAME_NAME_SIZE,
  type FrameElement,
  hitsElement,
  isFrame,
  isShape,
  textOf,
} from './elements.ts';
import type { Places } from './frames.ts';
import { type Bounds, expandBounds, type Point, rotatePoint, unionBounds } from './geometry.ts';
import { type CenteredText, frameLabel, LINE_HEIGHT, type MeasureText, shapeText } from './text.ts';

interface Entry extends Bounds {
  readonly element: CanvasElement;
}

/** Above this share of changed elements, the whole index is built again instead of updating it. */
const REBUILD_SHARE = 0.25;

/**
 * What is on screen: the document's elements plus the preview of the current gesture. It keeps a
 * spatial index over their bounds, and the ends of attached arrows up to date.
 */
export class Scene implements Places {
  /** Elements as they were given. */
  readonly #sources = new Map<string, CanvasElement>();
  /** The same elements with their arrows resolved, in the index. */
  readonly #entries = new Map<string, Entry>();
  /** Use `#search`, because it can be behind. */
  readonly #index = new RBush<Entry>();
  #indexed = true;
  #searches = 0;
  /** Arrows attached to each element. */
  readonly #arrows = new Map<string, Set<string>>();
  /** Ids of the elements in each group. */
  readonly #groups = new Map<string, Set<string>>();
  /** Ids of the elements that say each frame. `frames.ts` knows which of them count. */
  readonly #inFrames = new Map<string, Set<string>>();
  readonly #frames = new Set<string>();

  #measure: MeasureText;
  readonly #isResolved: boolean;

  /**
   * Without `measure`, text has no width, which is enough for a scene that has none. `isResolved` is
   * for arrows from another scene. They stay as they are, also without the elements at their ends.
   */
  constructor(
    elements: Iterable<CanvasElement> = [],
    measure: MeasureText = () => 0,
    isResolved = false,
  ) {
    this.#measure = measure;
    this.#isResolved = isResolved;
    this.apply(elements);
  }

  /** For another font, or the same one once it has loaded. */
  setMeasure(measure: MeasureText): void {
    this.#measure = measure;
    // Their text takes another part of the board now.
    const labeled = (element: CanvasElement) => element.type === 'arrow' && textOf(element) !== '';
    this.apply([...this.#sources.values()].filter(labeled));
  }

  get size(): number {
    return this.#entries.size;
  }

  /** Box around every element, or `null` when the scene is empty. */
  get bounds(): Bounds | null {
    return unionBounds(this.#entries.values());
  }

  /** Lets a board without groups skip looking for them. */
  get hasGroups(): boolean {
    return this.#groups.size > 0;
  }

  /** The elements in the group of this one, itself included. Only itself when it is not in one. */
  groupOf(id: string): Iterable<string> {
    const groupId = this.#sources.get(id)?.groupId;
    return (groupId && this.#groups.get(groupId)) || [id];
  }

  get frames(): readonly FrameElement[] {
    return Array.from(this.#frames, (id) => this.#sources.get(id) as FrameElement);
  }

  withFrameId(id: string): Iterable<string> {
    return this.#inFrames.get(id) ?? [];
  }

  /** The arrows that are attached to this element. */
  arrowsAt(id: string): Iterable<string> {
    return this.#arrows.get(id) ?? [];
  }

  get topZ(): number {
    let top = 0;
    for (const { element } of this.#entries.values()) top = Math.max(top, element.z);
    return top;
  }

  ids(): Iterable<string> {
    return this.#entries.keys();
  }

  /** Can be handed over on its own. */
  readonly get = (id: string): CanvasElement | undefined => this.#entries.get(id)?.element;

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

    if (touched.size > this.#entries.size * REBUILD_SHARE) {
      this.#indexed = false;
      this.#searches = 0;
    }
    for (const id of touched) {
      const old = this.#entries.get(id);
      if (old && this.#indexed) this.#index.remove(old);
      const source = this.#sources.get(id);
      if (!source) {
        this.#entries.delete(id);
        continue;
      }
      const element =
        source.type === 'arrow' && !this.#isResolved
          ? resolveArrow(source, (target) => this.#sources.get(target))
          : source;
      const entry = { ...boundsWithText(element, this.#measure), element };
      this.#entries.set(id, entry);
      if (this.#indexed) this.#index.insert(entry);
    }
  }

  /** Elements whose bounds touch the area, in paint order. */
  query(area: Bounds): CanvasElement[] {
    return this.#search(area)
      .map((entry) => entry.element)
      .sort(comparePaintOrder);
  }

  /**
   * The topmost element at a world point, among the ones that `accept` allows. `solid` also counts
   * the inside of a shape without a fill.
   */
  hitTest(
    point: Point,
    tolerance = 0,
    accept: (element: CanvasElement) => boolean = () => true,
    solid = false,
  ): CanvasElement | null {
    const area = expandBounds(
      { minX: point.x, minY: point.y, maxX: point.x, maxY: point.y },
      tolerance,
    );
    let top: CanvasElement | null = null;
    for (const { element } of this.#search(area)) {
      if (
        (!top || comparePaintOrder(element, top) > 0) &&
        accept(element) &&
        (hitsElement(element, point, tolerance, solid) ||
          hitsText(element, point, tolerance, this.#measure))
      )
        top = element;
    }
    return top;
  }

  /**
   * Building the index costs more than looking at every element once. A gesture that moves most of
   * the board changes it on every frame and searches it once, so the index waits for a second search.
   */
  #search(area: Bounds): Entry[] {
    if (!this.#indexed) {
      this.#searches++;
      if (this.#searches === 1)
        return [...this.#entries.values()].filter((entry) => intersects(entry, area));
      this.#index.clear().load([...this.#entries.values()]);
      this.#indexed = true;
    }
    return this.#index.search(area);
  }

  #link(element: CanvasElement): void {
    if (element.groupId) {
      const members = this.#groups.get(element.groupId) ?? new Set();
      this.#groups.set(element.groupId, members.add(element.id));
    }
    if (element.frameId) {
      const content = this.#inFrames.get(element.frameId) ?? new Set();
      this.#inFrames.set(element.frameId, content.add(element.id));
    }
    if (isFrame(element)) this.#frames.add(element.id);
    if (element.type !== 'arrow') return;
    for (const target of [element.startBinding, element.endBinding]) {
      if (target === null) continue;
      const arrows = this.#arrows.get(target) ?? new Set();
      this.#arrows.set(target, arrows.add(element.id));
    }
  }

  #unlink(id: string): void {
    const element = this.#sources.get(id);
    if (element?.groupId) {
      const members = this.#groups.get(element.groupId);
      members?.delete(id);
      if (members?.size === 0) this.#groups.delete(element.groupId);
    }
    if (element?.frameId) {
      const content = this.#inFrames.get(element.frameId);
      content?.delete(id);
      if (content?.size === 0) this.#inFrames.delete(element.frameId);
    }
    this.#frames.delete(id);
    if (element?.type !== 'arrow') return;
    for (const target of [element.startBinding, element.endBinding]) {
      if (target !== null) this.#arrows.get(target)?.delete(id);
    }
  }
}

/**
 * Text counts as part of its shape or arrow, also without a fill and next to the line, and the name
 * as part of its frame.
 */
function hitsText(
  element: CanvasElement,
  point: Point,
  tolerance: number,
  measure: MeasureText,
): boolean {
  if (isFrame(element)) {
    const { line, x, y, width } = frameLabel(element, measure);
    const label = { x: x + width / 2, y, width, height: FRAME_NAME_SIZE * LINE_HEIGHT };
    return line !== '' && isInText(label, point, tolerance);
  }
  if (textOf(element) === '') return false;
  if (element.type === 'arrow') return isInText(arrowLabel(element, measure), point, tolerance);
  if (!isShape(element) || element.fill !== 'none') return false;
  const local = rotatePoint(point, boxCenter(element), -element.rotation);
  // What is cut at the outline cannot be seen.
  return (
    isInText(shapeText(element, measure), local, tolerance) &&
    hitsElement(element, point, tolerance, true)
  );
}

function isInText(
  { x, y, width, height }: Pick<CenteredText, 'x' | 'y' | 'width' | 'height'>,
  point: Point,
  reach: number,
): boolean {
  return (
    Math.abs(point.x - x) <= width / 2 + reach &&
    point.y >= y - reach &&
    point.y <= y + height + reach
  );
}

export function intersects(a: Bounds, b: Bounds): boolean {
  return a.minX <= b.maxX && a.minY <= b.maxY && a.maxX >= b.minX && a.maxY >= b.minY;
}

export function comparePaintOrder(a: CanvasElement, b: CanvasElement): number {
  return a.z - b.z || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
