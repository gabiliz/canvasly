/** The colors on offer. Any other can be chosen too. */
export interface Swatch {
  readonly value: string;
  /** For people who cannot see it, and for the tooltip. */
  readonly label: string;
}

const swatch = (value: string, label: string): Swatch => ({ value, label });

export const LINE_COLORS = [
  swatch('#1f2937', 'Black'),
  swatch('#8b93a1', 'Gray'),
  swatch('#ffffff', 'White'),
  swatch('#dc2626', 'Red'),
  swatch('#d97706', 'Amber'),
  swatch('#16a34a', 'Green'),
  swatch('#0891b2', 'Teal'),
  swatch('#2563eb', 'Blue'),
  swatch('#7c3aed', 'Violet'),
  swatch('#db2777', 'Pink'),
];

export const FILL_COLORS = [
  swatch('#ffffff', 'White'),
  swatch('#e5e7eb', 'Gray'),
  swatch('#fecaca', 'Red'),
  swatch('#fed7aa', 'Orange'),
  swatch('#fde68a', 'Yellow'),
  swatch('#bbf7d0', 'Green'),
  swatch('#bfdbfe', 'Blue'),
  swatch('#ddd6fe', 'Violet'),
  swatch('#fbcfe8', 'Pink'),
  swatch('#1f2937', 'Black'),
];

export const HIGHLIGHTER_COLORS = [
  swatch('#facc15', 'Yellow'),
  swatch('#4ade80', 'Green'),
  swatch('#22d3ee', 'Teal'),
  swatch('#60a5fa', 'Blue'),
  swatch('#c084fc', 'Violet'),
  swatch('#f472b6', 'Pink'),
  swatch('#fb923c', 'Orange'),
];

export const NO_FILL = swatch('none', 'No fill');
export const AUTO = swatch('auto', 'Automatic');

export const BACKGROUND_COLORS = [
  AUTO,
  swatch('#ffffff', 'White'),
  swatch('#fdf6e3', 'Cream'),
  swatch('#e0f2fe', 'Light blue'),
  swatch('#dcfce7', 'Light green'),
  swatch('#fce7f3', 'Light pink'),
  swatch('#1d4ed8', 'Blue'),
  swatch('#0f6659', 'Teal'),
  swatch('#166534', 'Green'),
  swatch('#1f2937', 'Black'),
];

export const GRID_COLORS = [
  AUTO,
  swatch('#ffffff', 'White'),
  swatch('#1f2937', 'Black'),
  swatch('#8b93a1', 'Gray'),
  swatch('#2563eb', 'Blue'),
  swatch('#16a34a', 'Green'),
  swatch('#dc2626', 'Red'),
];

/** Whole looks for the board, in one click. */
export const BACKGROUNDS = [
  { label: 'Plain', settings: { background: 'auto', gridColor: 'auto', grid: false } },
  { label: 'Cutting mat', settings: { background: '#0f6659', gridColor: '#ffffff', grid: true } },
  { label: 'Graph paper', settings: { background: '#ffffff', gridColor: '#2563eb', grid: true } },
  { label: 'Chalkboard', settings: { background: '#14532d', gridColor: 'auto', grid: false } },
] as const;
