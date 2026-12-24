import type { CodeElement } from '@canvasly/shared';
import { expect, test } from 'vitest';
import { stubCanvas } from '../test-canvas.ts';
import { linesOfCode, needsCode, prepareCode } from './code.ts';
import { CODE_THEMES, codeTheme, LANGUAGES } from './code-themes.ts';
import { contrast } from './colors.ts';
import { tokenize } from './highlight.ts';
import { withText } from './text.ts';

const code: CodeElement = {
  id: 'code',
  type: 'code',
  z: 0,
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  rotation: 0,
  fontSize: 16,
  text: '',
  language: 'typescript',
  theme: 'dark',
};

test('is plain until the highlighter arrives, and then has colors', async () => {
  const element = { ...code, text: 'const a = 1;' };
  expect(linesOfCode(element)).toEqual([[{ text: 'const a = 1;', kind: 'plain' }]]);
  expect(needsCode([element])).toBe(true);
  await prepareCode();
  expect(linesOfCode(element)[0]?.[0]).toEqual({ text: 'const', kind: 'keyword' });
});

test('a part that takes several lines keeps its color, and nothing is lost', async () => {
  await prepareCode();
  const text = '/* one\n\ttwo */\n\nlet x = `a\nb`;';
  const lines = linesOfCode({ ...code, text });
  expect(lines[0]).toEqual([{ text: '/* one', kind: 'comment' }]);
  expect(lines[1]).toEqual([{ text: '  two */', kind: 'comment' }]);
  expect(lines[2]).toEqual([]);
  const joined = lines.map((line) => line.map((run) => run.text).join('')).join('\n');
  expect(joined).toBe(text.replace('\t', '  '));
});

test('every language on the list is known, and any other is plain', () => {
  for (const { value } of LANGUAGES) {
    const [first] = tokenize('x', value);
    expect(first?.text).toBe('x');
  }
  expect(tokenize('const a', 'klingon')).toEqual([{ text: 'const a', kind: 'plain' }]);
  // A name that every object has is not a theme.
  expect(codeTheme('constructor')).toBe(CODE_THEMES.dark);
});

test.each(Object.entries(CODE_THEMES))('everything can be read on the theme %s', (_, theme) => {
  const { label, background, border, ...colors } = theme;
  for (const [kind, color] of Object.entries(colors))
    expect(contrast(color, background), `${label}: ${kind}`).toBeGreaterThanOrEqual(4.5);
});

test('takes its size from the code, with a minimum, and keeps its corner', () => {
  // Every character is 10 wide.
  stubCanvas({ width: 800, height: 600 });
  const measure = () => 0;
  const empty = withText({ ...code, x: 5, y: 7 }, '', measure);
  expect(empty).toMatchObject({ x: 5, y: 7, height: 24 + 32 });
  expect(empty.width).toBeGreaterThan(200);
  const long = withText(code, `${'x'.repeat(50)}\n\n`, measure);
  expect(long).toMatchObject({ width: 500 + 32, height: 72 + 32 });
});
