import { type CanvasElement, elementSchema } from '@canvasly/shared';
import { expect, test } from 'vitest';
import * as Y from 'yjs';
import { arrow, ellipse, rectangle, sticky, text } from '../test-elements.ts';
import { BoardDocument } from './document.ts';

/** A board that someone else saved, with whatever their version writes. */
function saved(...elements: Record<string, unknown>[]) {
  const doc = new Y.Doc();
  const map = doc.getMap('elements');
  for (const element of elements) map.set(String(element.id), new Y.Map(Object.entries(element)));
  return { board: new BoardDocument([], doc), map };
}

const OPTIONS: [CanvasElement, Record<string, unknown>][] = [
  [rectangle, { shape: 'diamond', opacity: 0.5, groupId: 'a', locked: true }],
  [rectangle, { lookFill: rectangle.fill, lookStroke: null }],
  [sticky, { lookFill: 'none' }],
  [ellipse, { opacity: 0.1, groupId: null, locked: false }],
  [sticky, { fontSize: 32, opacity: 1 }],
  [arrow, { startHead: 'dot', endHead: 'none', opacity: 0.5, lookStroke: arrow.stroke }],
];

test('elements from before the options are the same as they were', () => {
  const before = [rectangle, ellipse, sticky, text, arrow];
  for (const element of before) expect(elementSchema.parse(element)).toStrictEqual(element);
  expect([...saved(...before).board.elements.values()]).toStrictEqual(before);
});

test.each(OPTIONS)('options are read back: %o', (element, options) => {
  expect(elementSchema.parse({ ...element, ...options })).toStrictEqual({ ...element, ...options });
});

test.each([
  [rectangle, { shape: 'hexagon' }],
  [rectangle, { opacity: 0 }],
  [rectangle, { opacity: 'half' }],
  [rectangle, { locked: 'yes' }],
  [rectangle, { groupId: 5 }],
  [rectangle, { lookFill: 'red', lookStroke: 'none' }],
  [sticky, { fontSize: -1 }],
  [arrow, { startHead: 'heart', endHead: 'heart' }],
])('a value that this version does not know leaves the element: %o %o', (element, options) => {
  const { board, map } = saved({ ...element, ...options });
  // The option counts as missing.
  expect(board.elements.get(element.id)).toEqual(element);

  // Editing something else keeps what the newer version wrote.
  board.change([{ ...(board.elements.get(element.id) as CanvasElement), z: 7 }]);
  expect((map.get(element.id) as Y.Map<unknown>).toJSON()).toEqual({
    ...element,
    ...options,
    z: 7,
  });
});
