import { type CanvasElement, elementSchema } from '@canvasly/shared';
import { expect, onTestFinished, test } from 'vitest';
import * as Y from 'yjs';
import { stubCanvas } from '../test-canvas.ts';
import { arrow, ellipse, rectangle, sticky, text } from '../test-elements.ts';
import { BoardDocument } from './document.ts';
import { CanvasEngine } from './engine.ts';
import { DEFAULT_STYLES } from './styles.ts';

/** A board that someone else saved, with whatever their version writes. */
function saved(...elements: Record<string, unknown>[]) {
  const doc = new Y.Doc();
  const map = doc.getMap('elements');
  for (const element of elements) map.set(String(element.id), new Y.Map(Object.entries(element)));
  return { board: new BoardDocument([], doc), doc, map };
}

const OPTIONS: [CanvasElement, Record<string, unknown>][] = [
  [rectangle, { shape: 'diamond', opacity: 0.5, groupId: 'a', locked: true }],
  [rectangle, { lookFill: rectangle.fill, lookStroke: null }],
  [sticky, { lookFill: 'none' }],
  [rectangle, { text: 'Login', color: 'auto', fontSize: 28 }],
  [ellipse, { text: '', color: '#dc2626' }],
  [arrow, { text: 'yes', color: '#dc2626', fontSize: 14 }],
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
  [rectangle, { text: ['rich'], color: 'rainbow', fontSize: 0 }],
  [ellipse, { text: 'x'.repeat(10_001) }],
  [arrow, { text: null, color: 7, fontSize: 'large' }],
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

test('opening a board from before the looks changes nothing in it', () => {
  stubCanvas({ width: 800, height: 600 });
  const { fill, stroke } = DEFAULT_STYLES.rectangle;
  const { board, doc } = saved({ ...rectangle, fill, stroke }, ellipse, sticky, text, arrow);
  const before = Y.encodeStateAsUpdate(doc);
  const layers = {
    root: document.createElement('div'),
    scene: document.createElement('canvas'),
    overlay: document.createElement('canvas'),
  };
  const engine = new CanvasEngine(board, layers);
  onTestFinished(() => engine.destroy());
  expect(engine.store.getState().styles).toStrictEqual(DEFAULT_STYLES);
  expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
});
