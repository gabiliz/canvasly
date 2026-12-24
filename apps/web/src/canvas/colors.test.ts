import { expect, test } from 'vitest';
import { boardColors, contrast, readableOn } from './colors.ts';

const theme = {
  text: '#181b21',
  grid: '#dddddd',
  accent: '#1d4ed8',
  guide: '#dc2626',
  handle: '#ffffff',
};

test('contrast is the one that WCAG defines', () => {
  expect(contrast('#000000', '#ffffff')).toBeCloseTo(21);
  expect(contrast('#ffffff', '#ffffff')).toBe(1);
  expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 1);
});

test('text is dark on light colors and white on dark ones', () => {
  expect(readableOn('#fde68a')).toBe('#1f2937');
  expect(readableOn('#1d4ed8')).toBe('#ffffff');
});

test('a board without a background follows the theme, also with a color for the grid', () => {
  const settings = { background: 'auto', gridColor: 'auto', grid: true };
  expect(boardColors(theme, settings)).toBe(theme);
  expect(boardColors(theme, { ...settings, gridColor: '#ff0000' })).toEqual({
    ...theme,
    grid: '#ff0000',
  });
});

test('what would disappear into the background changes, and the rest stays', () => {
  const colors = boardColors(theme, { background: '#1d4ed8', gridColor: '#ffffff', grid: true });
  expect(colors).toMatchObject({ text: '#ffffff', accent: '#ffffff', grid: '#ffffff' });
  const onCream = boardColors(theme, { background: '#fdf6e3', gridColor: 'auto', grid: true });
  expect(onCream).toMatchObject({ text: '#1f2937', accent: theme.accent, guide: theme.guide });
});
