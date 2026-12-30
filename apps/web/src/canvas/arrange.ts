/** What happens to the elements around the ones that change. The engine writes the results. */
import type { ArrowElement, CanvasElement } from '@canvasly/shared';
import { releaseBindings } from './bindings.ts';
import { boxCenter, hasPoints, isBox } from './elements.ts';
import type { Point } from './geometry.ts';

type Elements = ReadonlyMap<string, CanvasElement>;
/** An element with the ends of an attached arrow where its elements are now. */
type OnScreen = (id: string) => CanvasElement | undefined;

const NEW_ELEMENT_OFFSET = 20;

/** The arrows that lose an element when these are removed. They stay where they are now. */
export function releasedArrows(
  removed: ReadonlySet<string>,
  elements: Elements,
  onScreen: OnScreen,
): CanvasElement[] {
  const kept = { has: (id: string) => elements.has(id) && !removed.has(id) };
  const released: CanvasElement[] = [];
  for (const element of elements.values()) {
    if (element.type !== 'arrow' || removed.has(element.id)) continue;
    const lost = [element.startBinding, element.endBinding].some(
      (id) => id !== null && !kept.has(id),
    );
    if (lost) released.push(releaseBindings(onScreen(element.id) ?? element, kept));
  }
  return released;
}

/** The arrows with points between two of these elements, which have to move with them. */
export function carriedArrows(
  moved: ReadonlySet<string>,
  elements: Elements,
  onScreen: OnScreen,
): ArrowElement[] {
  if (moved.size < 2) return [];
  const isMoving = (id: string | null) => id !== null && moved.has(id);
  return [...elements.values()].flatMap((element) => {
    if (element.type !== 'arrow' || !hasPoints(element) || moved.has(element.id)) return [];
    if (!isMoving(element.startBinding) || !isMoving(element.endBinding)) return [];
    const arrow = onScreen(element.id);
    return arrow?.type === 'arrow' ? [arrow] : [];
  });
}

/** Several elements added in a row would hide each other in the same place. */
export function freePlace({ x, y }: Point, others: readonly CanvasElement[]): Point {
  const middles = others.map((element) =>
    isBox(element)
      ? boxCenter(element)
      : { x: (element.start.x + element.end.x) / 2, y: (element.start.y + element.end.y) / 2 },
  );
  let place = { x, y };
  // The grid moves an element by less than the offset.
  const isTaken = (middle: Point) =>
    Math.abs(middle.x - place.x) < NEW_ELEMENT_OFFSET &&
    Math.abs(middle.y - place.y) < NEW_ELEMENT_OFFSET;
  // Each element takes at most two of these places, so one of them is free. The limit is for
  // coordinates so large that adding the offset does not change them.
  for (let tries = 0; tries < 2 * middles.length && middles.some(isTaken); tries++)
    place = { x: place.x + NEW_ELEMENT_OFFSET, y: place.y + NEW_ELEMENT_OFFSET };
  return place;
}
