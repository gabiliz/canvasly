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
