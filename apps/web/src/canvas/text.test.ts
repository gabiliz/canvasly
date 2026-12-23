import { expect, test } from 'vitest';
import { sticky, text } from '../test-elements.ts';
import { type Box, boxCorners } from './elements.ts';
import { withText, wrapText } from './text.ts';

/** Every character is 10 wide. */
const measure = (value: string) => value.length * 10;

test.each([
  ['one two three', ['one two', 'three']],
  ['one\n\ntwo', ['one', '', 'two']],
  ['abcdefghijkl', ['abcdefgh', 'ijkl']],
  ['a abcdefghijkl', ['a', 'abcdefgh', 'ijkl']],
  ['', ['']],
])('wraps %j', (value, expected) => {
  expect(wrapText(value, 80, measure)).toEqual(expected);
});

test('a text takes the size of its lines and keeps its corner, even rotated', () => {
  const rotated = { ...text, rotation: 1 };
  const next = withText(rotated, 'Hello\nwonderful world', measure);
  expect(next).toMatchObject({ width: 150, height: 50 });
  const [before] = boxCorners(rotated);
  const [after] = boxCorners(next as Box);
  expect(after.x).toBeCloseTo(before.x);
  expect(after.y).toBeCloseTo(before.y);
});

test('a note grows when the text does not fit, and never shrinks', () => {
  const note = { ...sticky, width: 132, height: 100 };
  expect(withText(note, 'short', measure).height).toBe(100);
  expect(withText(note, 'a\nb\nc\nd', measure).height).toBe(132);
});
