import type { CanvasElement } from '@canvasly/shared';
import { expect, test } from 'vitest';
import { arrow, ellipse, rectangle } from '../test-elements.ts';
import { arrowHead, elementBounds, hitsElement } from './elements.ts';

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
