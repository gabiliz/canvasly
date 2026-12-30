import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { PERSON_COLORS, personColor } from './colors.ts';

const css = readFileSync(join(import.meta.dirname, '../forge-theme.css'), 'utf8');

/** `--forge-color-bg-canvas` of a theme. */
function boardOf(theme: 'light' | 'dark'): string {
  const block = css.split(`[data-theme="${theme}"] {`)[1]?.split('}')[0];
  const color = block?.match(/--forge-color-bg-canvas: (#[0-9a-f]{6});/)?.[1];
  if (!color) throw new Error(`No board color in the ${theme} theme`);
  return color;
}

const LIGHT_BOARD = boardOf('light');
const DARK_BOARD = boardOf('dark');

/** WCAG 2 contrast ratio. */
function contrast(a: string, b: string): number {
  const luminance = (color: string) => {
    const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
      const value = Number.parseInt(color.slice(start, start + 2), 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [light = 0, dark = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

test.each(PERSON_COLORS)('%s can be read under white text and seen on both boards', (color) => {
  expect(contrast(color, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  expect(contrast(color, LIGHT_BOARD)).toBeGreaterThanOrEqual(3);
  expect(contrast(color, DARK_BOARD)).toBeGreaterThanOrEqual(3);
});

test('people get different colors, and always the same one', () => {
  const ids = Array.from({ length: 200 }, () => crypto.randomUUID());
  expect(new Set(ids.map(personColor)).size).toBe(PERSON_COLORS.length);
  expect(ids.map(personColor)).toEqual(ids.map(personColor));
});
