import type { CanvasElement } from '@canvasly/shared';
import { isSame } from './document.ts';

/**
 * Repeats on `theirs` what a gesture did from `before` to `after`. So finishing a drag keeps the
 * color that someone else gave the element meanwhile.
 */
export function rebase(
  before: CanvasElement,
  after: CanvasElement,
  theirs: CanvasElement,
): CanvasElement {
  if (theirs.type !== after.type) return theirs;
  const own = Object.entries(after).filter(
    ([key, value]) => !isSame(before[key as keyof CanvasElement], value),
  );
  return { ...theirs, ...Object.fromEntries(own) };
}
