import { expect, test } from 'vitest';
import { snapEdgesToGrid, snapToElements } from './snapping.ts';

const target = { minX: 0, minY: 0, maxX: 100, maxY: 100 };

test('aligns the nearest edge and draws a guide across both elements', () => {
  const moving = { minX: 97, minY: 300, maxX: 157, maxY: 340 };
  const snap = snapToElements({ x: [97, 127, 157], y: [300, 320, 340] }, moving, [target], 6);
  expect(snap).toEqual({ dx: 3, dy: 0, guides: [{ axis: 'x', at: 100, from: 0, to: 340 }] });
});

test('does nothing when everything is too far', () => {
  const moving = { minX: 110, minY: 300, maxX: 130, maxY: 340 };
  const snap = snapToElements({ x: [110, 130], y: [300] }, moving, [target], 6);
  expect(snap).toEqual({ dx: 0, dy: 0, guides: [] });
});

test('the grid moves the first edge to the nearest line', () => {
  expect(snapEdgesToGrid({ x: [31, 90], y: [] })).toEqual({ dx: 9, dy: 0, guides: [] });
});
