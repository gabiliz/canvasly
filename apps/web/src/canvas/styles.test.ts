import { expect, test } from 'vitest';
import { arrow, rectangle, sticky, text } from '../test-elements.ts';
import { newArrow, newText } from './new-elements.ts';
import { DEFAULT_STYLES, styleOf, toolOf, toolStyle, withStyle } from './styles.ts';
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

test('a note breaks its lines again for another size, grows if it has to and never shrinks', () => {
  const note = { ...sticky, width: 132, height: 100, text: 'one two three' };
  // 100 wide inside, which is 10 characters at 20, and 5 at 40.
  const large = withStyle(note, { fontSize: 40 }, measure);
  expect(large).toMatchObject({ x: 0, y: 0, width: 132, height: 3 * 50 + 32, fontSize: 40 });
  expect(withStyle(large, { fontSize: 16 }, measure)).toMatchObject({ height: 182, fontSize: 16 });
});

test('code of another size gets another box in the same place', () => {
  const code = { ...text, type: 'code', language: 'json', theme: 'dark' } as const;
  const large = withStyle({ ...code, x: 7, y: 9 }, { fontSize: 36 }, measure);
  // One line, and the padding around it.
  expect(large).toMatchObject({ x: 7, y: 9, height: 36 * 1.5 + 2 * 36, fontSize: 36 });
});

test('elements from before there was a choice say what they look like', () => {
  expect(styleOf(sticky)).toMatchObject({ fontSize: 20, opacity: 1 });
  expect(styleOf(arrow)).toMatchObject({ startHead: 'none', endHead: 'arrow', opacity: 1 });
  expect([arrow, rectangle].map(toolOf)).toEqual(['arrow', 'rectangle']);
  // And a change of something else does not write it down.
  expect(withStyle(arrow, { stroke: '#dc2626' }, measure)).toEqual({ ...arrow, stroke: '#dc2626' });
});

test('each tool draws what its name says, whatever heads were chosen for an element', () => {
  const styles = {
    ...DEFAULT_STYLES,
    arrow: { ...DEFAULT_STYLES.arrow, endHead: 'none' },
    line: { ...DEFAULT_STYLES.line, stroke: '#dc2626', endHead: 'triangle' },
  } as const;
  const draw = (tool: 'arrow' | 'line') => newArrow(tool, { id: 'new', z: 1 }, arrow, styles);
  expect(toolOf(draw('arrow'))).toBe('arrow');
  expect(toolOf(draw('line'))).toBe('line');
  expect(draw('line')).toMatchObject({ stroke: '#dc2626', endHead: 'none' });
  const chosen = { ...styles, arrow: { ...styles.arrow, startHead: 'dot' } } as const;
  expect(toolStyle('arrow', chosen)).toMatchObject({ startHead: 'dot', endHead: 'none' });
});
