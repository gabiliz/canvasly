/** The looks that a board can have. Everyone on a board sees the same one. */
import type { BoardSettings, LookName } from '@canvasly/shared';

export interface BoardLook {
  readonly label: string;
  /** What choosing it writes. Each of these can still be changed on its own afterwards. */
  readonly settings: Required<BoardSettings>;
  /** Of lines, and of text that is right on the board. */
  readonly ink: string;
  /** Of the thin line of new shapes and arrows. */
  readonly strokeWidth: number;
  readonly fills: Readonly<Record<'rectangle' | 'diamond' | 'ellipse' | 'sticky', string>>;
}

/** In the order in which they are offered. */
export const LOOKS: Readonly<Record<LookName, BoardLook>> = {
  studio: {
    label: 'Studio',
    settings: {
      look: 'studio',
      lines: 'clean',
      corners: 'soft',
      font: 'sans',
      background: '#fbfcfb',
      grid: true,
      gridStyle: 'dots',
      gridColor: '#c3d3cd',
    },
    ink: '#14231f',
    strokeWidth: 2,
    fills: { rectangle: '#d5efe6', diamond: '#ffe3a3', ellipse: '#ffd2c2', sticky: '#ffe08a' },
  },
  notebook: {
    label: 'Notebook',
    settings: {
      look: 'notebook',
      lines: 'sketch',
      corners: 'soft',
      font: 'hand',
      background: '#fdf8ec',
      grid: true,
      gridStyle: 'ruled',
      gridColor: '#c9dbea',
    },
    ink: '#2b3354',
    strokeWidth: 2,
    fills: { rectangle: '#dbe8f7', diamond: '#fbe6a8', ellipse: '#f8d3cf', sticky: '#fdeb9b' },
  },
  mat: {
    label: 'Cutting mat',
    settings: {
      look: 'mat',
      lines: 'clean',
      corners: 'square',
      font: 'sans',
      background: '#0f6659',
      grid: true,
      gridStyle: 'lines',
      gridColor: '#378075',
    },
    ink: '#f4fbf8',
    strokeWidth: 2.2,
    fills: { rectangle: '#1c7a6b', diamond: '#0c463d', ellipse: '#268071', sticky: '#ffd98a' },
  },
  blueprint: {
    label: 'Blueprint',
    settings: {
      look: 'blueprint',
      lines: 'clean',
      corners: 'square',
      font: 'mono',
      background: '#173a63',
      grid: true,
      gridStyle: 'lines',
      gridColor: '#335276',
    },
    ink: '#e6f0fb',
    strokeWidth: 1.5,
    fills: { rectangle: 'none', diamond: 'none', ellipse: 'none', sticky: '#cfe3f8' },
  },
  chalk: {
    label: 'Chalkboard',
    settings: {
      look: 'chalk',
      lines: 'sketch',
      corners: 'soft',
      font: 'hand',
      background: '#2a312f',
      grid: false,
      gridStyle: 'lines',
      gridColor: '#454b49',
    },
    ink: '#f3efe4',
    strokeWidth: 2.6,
    fills: { rectangle: 'none', diamond: 'none', ellipse: 'none', sticky: '#f3d98b' },
  },
  stickers: {
    label: 'Stickers',
    settings: {
      look: 'stickers',
      lines: 'clean',
      corners: 'round',
      font: 'rounded',
      background: '#fff1e6',
      grid: false,
      gridStyle: 'lines',
      gridColor: '#efd3bd',
    },
    ink: '#2a1d2e',
    strokeWidth: 3.5,
    fills: { rectangle: '#8fd9c4', diamond: '#ffc94d', ellipse: '#ff9c86', sticky: '#ffe27a' },
  },
};

/** The ink of the look, unless the board has another background, where it might not be readable. */
export function inkOf({
  look,
  background,
}: Pick<BoardSettings, 'look' | 'background'>): string | null {
  if (!look) return null;
  const { ink, settings } = LOOKS[look];
  return background.toLowerCase() === settings.background ? ink : null;
}
