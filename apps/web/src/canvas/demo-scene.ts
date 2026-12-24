import type { CanvasElement } from '@canvasly/shared';
import { DEFAULT_STYLES } from './styles.ts';

const PALETTE = [
  { fill: '#bfdbfe', stroke: '#2563eb' },
  { fill: '#bbf7d0', stroke: '#16a34a' },
  { fill: '#fde68a', stroke: '#d97706' },
  { fill: '#fecaca', stroke: '#dc2626' },
  { fill: '#ddd6fe', stroke: '#7c3aed' },
] as const;
const CELL = 180;

/** The same `count` always gives the same scene, so benchmark runs are comparable. */
export function createDemoScene(count: number): CanvasElement[] {
  const random = seededRandom(count);
  // Wider than tall, like most screens.
  const columns = Math.ceil(Math.sqrt(count * 1.6));
  return Array.from({ length: count }, (_, index): CanvasElement => {
    const id = `demo-${index}`;
    const x = (index % columns) * CELL + random() * 60;
    const y = Math.floor(index / columns) * CELL + random() * 60;
    const width = 60 + random() * 100;
    const height = 60 + random() * 100;
    const kind = index % 3;
    if (kind === 2)
      return {
        id,
        z: index,
        type: 'arrow',
        start: { x, y },
        end: { x: x + width, y: y + (random() - 0.5) * 2 * height },
        startBinding: null,
        endBinding: null,
        stroke: DEFAULT_STYLES.arrow.stroke,
      };
    const colors = PALETTE[Math.floor(random() * PALETTE.length)] ?? PALETTE[0];
    const type = kind === 0 ? 'rectangle' : 'ellipse';
    return { id, z: index, type, x, y, width, height, rotation: 0, ...colors };
  });
}

/** Mulberry32, because `Math.random` cannot be seeded. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}
