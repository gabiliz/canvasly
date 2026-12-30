import type { CanvasElement } from '@canvasly/shared';
import { expect, test, vi } from 'vitest';
import { stubCanvas } from '../test-canvas.ts';
import { arrow, rectangle, sticky, text } from '../test-elements.ts';
import { drawScene } from './renderer.ts';
import { Scene } from './scene.ts';

/** Draws on a board, and returns how the see-through parts were painted. */
function draw(
  elements: CanvasElement[],
  { sketch = false, size = { width: 800, height: 600 } } = {},
) {
  const context = Object.assign(stubCanvas(size), {
    drawImage: vi.fn(),
    globalAlpha: 1,
  });
  const alphas: number[] = [];
  Object.defineProperty(context, 'globalAlpha', { set: (value: number) => alphas.push(value) });
  drawScene(
    { context: context as never, size, pixelRatio: 1 },
    new Scene(elements),
    { x: -20, y: -20, zoom: 1 },
    {
      fontFamily: 'sans-serif',
      textColor: '#000000',
      gridColor: '#000000',
      gridMajor: false,
      look: { sketch, radius: 0, codeRadius: 0 },
      measure: (line) => line.length * 10,
    },
  );
  return { copies: context.drawImage.mock.calls, alphas };
}

test('what is not see-through is painted right on the board', () => {
  expect(draw([rectangle, arrow, sticky, { ...text, opacity: 1 }])).toEqual({
    copies: [],
    alphas: [],
  });
});

test('one call is see-through by itself', () => {
  const hollow = { ...rectangle, fill: 'none', opacity: 0.5 };
  const line = { ...arrow, id: 'line', endHead: 'none', dash: 'dashed', opacity: 0.25 } as const;
  const { copies, alphas } = draw([hollow, { ...line, z: 1 }, { ...arrow, z: 2, opacity: 0.75 }]);
  expect(copies).toEqual([]);
  // In paint order, and always back to 1.
  expect(alphas).toEqual([0.5, 1, 0.25, 1, 0.75, 1]);
});

test('a highlighter multiplies its own opacity', () => {
  const highlight = {
    ...rectangle,
    type: 'freehand',
    brush: 'highlighter',
    points: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
  } as const;
  expect(draw([highlight]).alphas).toEqual([0.45, 1]);
  expect(draw([{ ...highlight, opacity: 0.5 }]).alphas).toContain(0.225);
});

test('several parts are painted together first, and then copied once with the opacity', () => {
  const { copies, alphas } = draw([
    { ...rectangle, opacity: 0.5 },
    { ...sticky, z: 1, x: 200, opacity: 0.25 },
  ]);
  expect(alphas).toEqual([0.5, 0.25]);
  expect(copies).toHaveLength(2);
  const [first, second] = copies.map(([, x, y, width, height, toX, toY]) => ({
    x,
    y,
    width,
    height,
    toX,
    toY,
  }));
  // The camera is 20 away, and there is room for the line and for what a hand misses.
  expect(first).toMatchObject({ x: 0, y: 0, toX: 14, toY: 14 });
  // Next to each other on the sheet.
  expect(second?.x).toBe(first?.width);
});

test('drawn by hand, a dashed line or a head is one more part', () => {
  expect(draw([{ ...arrow, opacity: 0.5 }]).copies).toHaveLength(0);
  expect(draw([{ ...arrow, opacity: 0.5 }], { sketch: true }).copies).toHaveLength(1);
  expect(draw([{ ...arrow, dash: 'dashed', opacity: 0.5 }]).copies).toHaveLength(1);
  expect(draw([{ ...arrow, endHead: 'triangle', opacity: 0.5 }]).copies).toHaveLength(1);
});

test('only the part of the board that can be seen is copied', () => {
  const far = { ...rectangle, id: 'far', x: 5_000, opacity: 0.5 };
  const huge = { ...rectangle, width: 50_000, height: 50_000, opacity: 0.5 };
  expect(draw([far]).copies).toEqual([]);
  const [copy, ...others] = draw([huge]).copies;
  expect(others).toEqual([]);
  expect(copy?.slice(3)).toEqual([786, 586, 14, 14, 786, 586]);
});

test('an element larger than the sheet is copied in pieces that meet and do not overlap', () => {
  const large = { ...rectangle, width: 5_000, height: 3_000, opacity: 0.5 };
  const { copies, alphas } = draw([large], { size: { width: 6_000, height: 4_000 } });
  const pieces = copies.map(([, fromX, fromY, fromWidth, fromHeight, x, y, width, height]) => {
    // Each fills the sheet from its corner, and keeps its size.
    expect([fromX, fromY, fromWidth, fromHeight]).toEqual([0, 0, width, height]);
    expect(Math.max(width, height)).toBeLessThanOrEqual(2_048);
    return { x, y, right: x + width, bottom: y + height };
  });
  expect(alphas).toEqual(pieces.map(() => 0.5));
  const area = {
    x: Math.min(...pieces.map(({ x }) => x)),
    y: Math.min(...pieces.map(({ y }) => y)),
    right: Math.max(...pieces.map(({ right }) => right)),
    bottom: Math.max(...pieces.map(({ bottom }) => bottom)),
  };
  // All of the element, with its line. The camera is 20 away.
  expect(area.x).toBeLessThanOrEqual(19);
  expect(area.y).toBeLessThanOrEqual(19);
  expect(area.right).toBeGreaterThanOrEqual(5_021);
  expect(area.bottom).toBeGreaterThanOrEqual(3_021);
  // An overlap would be darker, and a gap would show the board. Every place is in one piece.
  const edges = (side: 'x' | 'y', end: 'right' | 'bottom') =>
    [...new Set(pieces.flatMap((piece) => [piece[side], piece[end]]))].sort((a, b) => a - b);
  for (const x of edges('x', 'right').slice(0, -1))
    for (const y of edges('y', 'bottom').slice(0, -1)) {
      const here = pieces.filter(
        (piece) => piece.x <= x && x < piece.right && piece.y <= y && y < piece.bottom,
      );
      expect(here).toHaveLength(1);
    }
  expect(pieces).toHaveLength(6);
});
