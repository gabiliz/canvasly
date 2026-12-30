import { expect, test } from 'vitest';
import { arrow, rectangle, sticky } from '../test-elements.ts';
import { cloneElements, parseElements, serializeElements } from './clipboard.ts';

const attached = { ...arrow, startBinding: 'rectangle', endBinding: 'sticky' };

test('copied elements come back, without attachments to what was left behind', () => {
  expect(parseElements(serializeElements([rectangle, attached]))).toEqual([
    rectangle,
    { ...attached, endBinding: null },
  ]);
});

test.each([
  'just some text',
  '{"type":"canvasly/elements"',
  '{"type":"canvasly/elements","elements":[]}',
  JSON.stringify({
    type: 'canvasly/elements',
    elements: [{ ...rectangle, fill: 'url(https://example.com)' }],
  }),
  JSON.stringify({ type: 'canvasly/elements', elements: [{ ...rectangle, width: -1 }] }),
])('anything else is refused: %s', (value) => {
  expect(parseElements(value)).toBeNull();
});

test('clones get new ids, go on top and stay attached to each other', () => {
  const [box, note, line] = cloneElements(
    [rectangle, { ...sticky, z: 1 }, { ...attached, z: 2 }],
    { x: 10, y: 20 },
    7,
  );
  expect(box).toMatchObject({ x: 10, y: 20, z: 8 });
  expect(box?.id).not.toBe('rectangle');
  expect(line).toMatchObject({ startBinding: box?.id, endBinding: note?.id, z: 10 });
});

test('clones are not locked, and each group of them is a new one', () => {
  const [a, b, c, d] = cloneElements(
    [
      { ...rectangle, id: 'a', z: 1, groupId: 'one', locked: true },
      { ...rectangle, id: 'b', z: 2, groupId: 'one' },
      { ...rectangle, id: 'c', z: 3, groupId: 'two' },
      { ...rectangle, id: 'd', z: 4, groupId: null },
    ],
    { x: 0, y: 0 },
    0,
  );
  expect(a?.locked).toBe(false);
  expect(a?.groupId).toBe(b?.groupId);
  expect(new Set([a?.groupId, c?.groupId, 'one', 'two']).size).toBe(4);
  expect(d?.groupId).toBeNull();
});

test('copies keep the colors that a look gave, and which ones someone chose', () => {
  const box = { ...rectangle, lookFill: rectangle.fill, lookStroke: null };
  const line = { ...arrow, z: 1, lookStroke: arrow.stroke };
  const copied = parseElements(serializeElements([box, line])) ?? [];
  expect(copied).toEqual([box, line]);
  expect(cloneElements(copied, { x: 0, y: 0 }, 0)).toMatchObject([
    { fill: rectangle.fill, lookFill: rectangle.fill, lookStroke: null },
    { stroke: arrow.stroke, lookStroke: arrow.stroke },
  ]);
});

test.each([rectangle, arrow])(
  'copies keep the text of a $type, its color and its size',
  (element) => {
    const box = { ...element, text: 'Login', color: '#dc2626', fontSize: 28 };
    const copied = parseElements(serializeElements([box])) ?? [];
    expect(copied).toEqual([box]);
    const [copy] = cloneElements(copied, { x: 0, y: 0 }, 0);
    expect(copy).toEqual({ ...box, id: copy?.id, z: 1 });
  },
);
