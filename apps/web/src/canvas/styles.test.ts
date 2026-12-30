import { expect, test } from 'vitest';
import { rectangle, sticky, text } from '../test-elements.ts';
import { newText } from './new-elements.ts';
import { DEFAULT_STYLES, withStyle } from './styles.ts';
import { keepsAspect, resize } from './transform.ts';

/** Every character is as wide as half of the size. */
const measure = (line: string, fontSize: number) => (line.length * fontSize) / 2;

test('text of another size keeps its corner and gets a box that fits', () => {
  expect(withStyle(text, { fontSize: 40 }, measure)).toEqual({
    ...text,
    fontSize: 40,
    width: 100,
    height: 50,
  });
  // The color says nothing about the size.
  expect(withStyle(text, { color: '#dc2626' }, measure)).toEqual({ ...text, color: '#dc2626' });
  expect(withStyle(rectangle, { fill: 'none' }, measure)).toEqual({ ...rectangle, fill: 'none' });
});

test('new text has the size that was last chosen, with its first line on the pointer', () => {
  const styles = { ...DEFAULT_STYLES, text: { color: 'auto', fontSize: 40 } };
  const created = newText('text', { id: 'new', z: 1 }, { x: 10, y: 100 }, styles, measure);
  expect(created).toMatchObject({ id: 'new', fontSize: 40, x: 10, y: 75, height: 50, text: '' });
});

test('a note with a size of its own for the text can still be made wider', () => {
  const note = { ...sticky, fontSize: 32 };
  expect(keepsAspect([note])).toBe(false);
  expect(resize([note], note, 'e', { x: 100, y: 0 }, false)[0]).toMatchObject({
    width: 200,
    height: note.height,
    fontSize: 32,
  });
});
