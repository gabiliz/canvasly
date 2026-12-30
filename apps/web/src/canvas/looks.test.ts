import { boardSettingsSchema, elementSchema } from '@canvasly/shared';
import { describe, expect, test } from 'vitest';
import { rectangle } from '../test-elements.ts';
import { boardColors, boardText, contrast, readableOn } from './colors.ts';
import { inkOf, LOOKS } from './looks.ts';

describe.each(Object.entries(LOOKS))('%s', (name, { settings, ink, fills }) => {
  test('is saved as it is', () => {
    expect(settings.look).toBe(name);
    expect(boardSettingsSchema.parse(settings)).toStrictEqual(settings);
    for (const [type, fill] of Object.entries(fills))
      expect(
        elementSchema.safeParse({ ...rectangle, fill, stroke: ink, lookFill: fill }).success,
        type,
      ).toBe(true);
  });

  test('has text that can be read on the board, in every shape and on notes', () => {
    const { background } = settings;
    expect(contrast(ink, background)).toBeGreaterThanOrEqual(4.5);
    for (const type of ['rectangle', 'diamond', 'ellipse'] as const) {
      const behind = fills[type] === 'none' ? background : fills[type];
      expect(contrast(ink, behind), type).toBeGreaterThanOrEqual(4.5);
    }
    // Automatic, as in every note.
    expect(contrast(readableOn(fills.sticky), fills.sticky)).toBeGreaterThanOrEqual(4.5);
  });
});

test('text has the ink of the look, and is still readable on another background', () => {
  const { settings, ink } = LOOKS.notebook;
  const theme = { text: '#1', grid: '#2', accent: '#1d4ed8', guide: '#dc2626', handle: '#5' };
  expect(boardText(settings)).toBe(ink);
  expect(boardColors(theme, settings).text).toBe(ink);
  expect(boardText({ ...settings, background: '#1f2937' })).toBe('#ffffff');
  expect(boardText({ ...settings, background: 'auto' })).toBeNull();
  // A board from before the looks.
  expect(inkOf({ background: settings.background })).toBeNull();
  expect(boardText({ background: settings.background })).toBe('#1f2937');
});

test('settings from before the looks are the same as they were', () => {
  const before = {
    lines: 'clean',
    font: 'sans',
    background: 'auto',
    gridColor: 'auto',
    grid: false,
  };
  expect(boardSettingsSchema.parse({})).toEqual(before);
  // Only a newer version knows these.
  expect(boardSettingsSchema.parse({ look: 'neon', gridStyle: 'hexagons' })).toEqual(before);
});
