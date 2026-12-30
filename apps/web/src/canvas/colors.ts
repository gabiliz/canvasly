import type { BoardSettings } from '@canvasly/shared';
import { inkOf } from './looks.ts';

const DARK = '#1f2937';
const LIGHT = '#ffffff';
/** WCAG asks for this much between a control and what is around it. */
const MIN_CONTRAST = 3;

/** What the board is drawn with, besides the colors of its elements. */
export interface BoardColors {
  readonly text: string;
  readonly grid: string;
  readonly accent: string;
  readonly guide: string;
  readonly handle: string;
}

/**
 * The colors of the theme, or others when the board has its own background: the theme's were chosen
 * for its own, and a green selection cannot be seen on a green board.
 */
export function boardColors(
  theme: BoardColors,
  settings: Pick<BoardSettings, 'background' | 'gridColor' | 'look'>,
): BoardColors {
  const { background, gridColor } = settings;
  const grid = gridColor === 'auto' ? null : gridColor;
  if (background === 'auto') return grid ? { ...theme, grid } : theme;
  const text = boardText(settings) ?? theme.text;
  const visible = (color: string) => (contrast(color, background) >= MIN_CONTRAST ? color : text);
  return {
    text,
    grid: grid ?? `${text}40`,
    accent: visible(theme.accent),
    guide: visible(theme.guide),
    handle: background,
  };
}

/** The color of text that is right on the board, or `null` when it follows the theme. */
export function boardText(settings: Pick<BoardSettings, 'background' | 'look'>): string | null {
  if (settings.background === 'auto') return null;
  return inkOf(settings) ?? readableOn(settings.background);
}

/** Dark or white, whichever is easier to read on this color. */
export function readableOn(background: string): string {
  return contrast(DARK, background) >= contrast(LIGHT, background) ? DARK : LIGHT;
}

/** From 1 to 21, as WCAG defines it. */
export function contrast(a: string, b: string): number {
  const [low = 0, high = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

const luminances = new Map<string, number>();

/** Kept, because notes ask for it on every frame. There are few colors, but anyone can add more. */
function luminance(color: string): number {
  let value = luminances.get(color);
  if (value === undefined) {
    const [red, green, blue] = [1, 3, 5].map((start) => {
      const channel = Number.parseInt(color.trim().slice(start, start + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    value = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    if (luminances.size > 1_000) luminances.clear();
    luminances.set(color, value);
  }
  return value;
}
