import type { CanvasElement } from '@canvasly/shared';
import { describe, expect, test } from 'vitest';
import { arrow, ellipse, rectangle } from '../test-elements.ts';
import { resolveArrow } from './bindings.ts';
import { arrowHead, arrowPieces, arrowPoints, elementBounds, hitsElement } from './elements.ts';

const INSIDE = { x: 50, y: 25 };

test.each<CanvasElement>([rectangle, ellipse])(
  'without a fill, a $type is only its outline',
  (shape) => {
    const hollow = { ...shape, fill: 'none' } as CanvasElement;
    expect(hitsElement(shape, INSIDE, 0)).toBe(true);
    expect(hitsElement(hollow, INSIDE, 0)).toBe(false);
    expect(hitsElement(hollow, INSIDE, 0, true)).toBe(true);
    expect(hitsElement(hollow, { x: 0, y: 25 }, 0)).toBe(true);
    // Close to the line, from both sides.
    expect(hitsElement(hollow, { x: 4, y: 25 }, 4)).toBe(true);
    expect(hitsElement(hollow, { x: -4, y: 25 }, 4)).toBe(true);
  },
);

test('a shape smaller than its line can still be hit', () => {
  const tiny = { ...rectangle, width: 2, height: 2, fill: 'none', strokeWidth: 8 } as const;
  expect(hitsElement(tiny, { x: 1, y: 1 }, 0)).toBe(true);
});

test('a thick line takes more space and has a bigger head', () => {
  const thick = { ...arrow, strokeWidth: 8 };
  expect(elementBounds({ ...rectangle, strokeWidth: 8 }).minX).toBe(-4);
  expect(elementBounds(rectangle).minX).toBe(-1);
  const length = (element: typeof arrow) => {
    const [left] = arrowHead(element);
    return Math.hypot(left.x - element.end.x, left.y - element.end.y);
  };
  expect(length(arrow)).toBeCloseTo(14);
  expect(length(thick)).toBeCloseTo(26);
});

describe('a curved arrow', () => {
  /** From left to right, passing 50 above the middle. */
  const curved = { ...arrow, end: { x: 100, y: 0 }, bend: -0.5 };

  test('is where its line is, and not where a straight one would be', () => {
    expect(arrowPieces(curved)).toEqual([{ middle: { x: 50, y: -50 }, length: 100 }]);
    expect(hitsElement(curved, { x: 50, y: -50 }, 0)).toBe(true);
    expect(hitsElement(curved, { x: 50, y: 0 }, 4)).toBe(false);
    expect(elementBounds(curved).minY).toBeLessThanOrEqual(-50);
  });

  test('has a head that follows the curve', () => {
    const [left, right] = arrowHead(curved);
    // It arrives going down, so both sides of the head are above the end.
    expect(left.y).toBeLessThan(0);
    expect(right.y).toBeLessThan(0);
  });

  test('leaves the element it is attached to in the direction of the curve', () => {
    const box = { ...rectangle, x: -50, y: -50, width: 100, height: 100 };
    const attached = { ...curved, end: { x: 400, y: 0 }, startBinding: 'rectangle' };
    const straight = resolveArrow({ ...attached, bend: 0 }, () => box);
    const resolved = resolveArrow(attached, () => box);
    expect(straight.start).toEqual({ x: 54, y: 0 });
    expect(resolved.start.y).toBeLessThan(-25);
  });
});

describe('an arrow with points', () => {
  const points = [
    { x: 80, y: -60 },
    { x: 160, y: 40 },
  ];
  const winding = { ...arrow, end: { x: 200, y: 0 }, bend: 0.5, points };

  test('passes through all of them, and can be hit there', () => {
    const line = arrowPoints(winding);
    for (const point of [winding.start, ...points, winding.end]) {
      expect(line).toContainEqual({ x: expect.closeTo(point.x), y: expect.closeTo(point.y) });
      expect(hitsElement(winding, point, 0)).toBe(true);
    }
    expect(hitsElement(winding, { x: 80, y: 0 }, 4)).toBe(false);
    expect(elementBounds(winding)).toMatchObject({ minY: expect.any(Number) });
    expect(elementBounds(winding).minY).toBeLessThanOrEqual(-60);
    expect(elementBounds(winding).maxY).toBeGreaterThanOrEqual(40);
  });

  test('arrives from the last one', () => {
    const down = { ...winding, points: [{ x: 200, y: -100 }] };
    const [left, right] = arrowHead(down);
    expect(left.y).toBeLessThan(0);
    expect(right.y).toBeLessThan(0);
  });

  test('leaves the element it is attached to towards the first one', () => {
    const box = { ...rectangle, x: -50, y: -50, width: 100, height: 100 };
    const attached = { ...winding, startBinding: 'rectangle', points: [{ x: 0, y: -200 }] };
    expect(resolveArrow(attached, () => box).start).toEqual({ x: 0, y: -54 });
  });
});
