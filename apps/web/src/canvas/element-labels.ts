import type { CanvasElement } from '@canvasly/shared';
import {
  isBox,
  isDiamond,
  isFrame,
  isHighlighter,
  isLine,
  keepsWithoutText,
  textOf,
} from './elements.ts';
import { countContent } from './frames.ts';

const NAMES: Record<CanvasElement['type'], string> = {
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  arrow: 'Arrow',
  freehand: 'Drawing',
  text: 'Text',
  code: 'Code',
  sticky: 'Sticky note',
  frame: 'Frame',
};
/** Enough of a long note to know which one an arrow points at. */
const EXCERPT_LENGTH = 40;

type Elements = ReadonlyMap<string, CanvasElement>;

/**
 * What a screen reader says for an element: what it is, all of its text and what it connects, or how
 * much is in it.
 */
export function describeElement(element: CanvasElement, elements: Elements): string {
  if (isFrame(element))
    return `${nameWithText(element)}, ${countElements(countContent(element, elements))}`;
  if (isBox(element)) return nameWithText(element);
  const from = describeEnd(element.startBinding, elements);
  const to = describeEnd(element.endBinding, elements);
  return `${nameWithText(element)}${from && ` from ${from}`}${to && ` to ${to}`}`;
}

function describeEnd(id: string | null, elements: Elements): string {
  const element = id === null ? undefined : elements.get(id);
  if (!element) return '';
  const name = nameWithText(element, EXCERPT_LENGTH);
  return `${name.charAt(0).toLowerCase()}${name.slice(1)}`;
}

function nameOf(element: CanvasElement): string {
  if (isHighlighter(element)) return 'Highlight';
  if (isDiamond(element)) return 'Diamond';
  return isLine(element) ? 'Line' : NAMES[element.type];
}

/** Without the number of elements in a frame. */
export function nameWithText(element: CanvasElement, maxLength = Number.POSITIVE_INFINITY): string {
  const name = nameOf(element);
  const text = textOf(element).trim().replace(/\s+/g, ' ');
  // Most shapes and arrows have no text, and that is not worth saying.
  if (text === '')
    return keepsWithoutText(element) || !('text' in element) ? name : `${name}, empty`;
  return `${name} “${text.length > maxLength ? `${text.slice(0, maxLength)}…` : text}”`;
}

export function countElements(count: number): string {
  return count === 1 ? '1 element' : `${count} elements`;
}
