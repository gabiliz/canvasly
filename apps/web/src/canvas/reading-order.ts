import type { CanvasElement } from '@canvasly/shared';
import { shapeBounds } from './elements.ts';

/** People do not line things up exactly, so tops this close, in world units, are one row. */
const ROW_TOLERANCE = 40;

/** Ids in rows from the top, each from left to right, as people read. */
export function readingOrder(elements: Iterable<CanvasElement>): string[] {
  const entries = Array.from(elements, (element) => {
    const { minX, minY } = shapeBounds(element);
    return { id: element.id, left: minX, top: minY, row: 0 };
  }).sort((a, b) => a.top - b.top);
  let row = Number.NEGATIVE_INFINITY;
  for (const entry of entries) {
    if (entry.top - row > ROW_TOLERANCE) row = entry.top;
    entry.row = row;
  }
  return entries
    .sort((a, b) => a.row - b.row || a.left - b.left || a.top - b.top || (a.id < b.id ? -1 : 1))
    .map(({ id }) => id);
}
