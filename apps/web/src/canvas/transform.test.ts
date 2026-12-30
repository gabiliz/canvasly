import type { CanvasElement } from '@canvasly/shared';
import { describe, expect, test } from 'vitest';
import { arrow, rectangle, text } from '../test-elements.ts';
import { type Box, boxCorners } from './elements.ts';
import { type ResizeHandle, resize, rotateAbout, selectionFrame, translate } from './transform.ts';

function drag(
  elements: readonly CanvasElement[],
  handle: ResizeHandle,
  x: number,
  y: number,
  lockAspect = false,
) {
  return resize(elements, selectionFrame(elements) as Box, handle, { x, y }, lockAspect);
}

describe('resize', () => {
  test.each<[ResizeHandle, object]>([
    ['se', { x: 0, y: 0, width: expect.closeTo(110), height: 70 }],
    ['nw', { x: 10, y: 20, width: 90, height: 30 }],
    ['e', { x: 0, y: 0, width: expect.closeTo(110), height: 50 }],
    ['n', { x: 0, y: 20, width: 100, height: 30 }],
  ])('dragging %s moves only its sides', (handle, expected) => {
    expect(drag([rectangle], handle, 10, 20)[0]).toMatchObject(expected);
  });

  test('stops before turning inside out', () => {
    expect(drag([rectangle], 'se', -500, -500)[0]).toMatchObject({ x: 0, width: 8, height: 8 });
  });

  test('can keep the proportions', () => {
    expect(drag([rectangle], 'se', 100, 0, true)[0]).toMatchObject({ width: 200, height: 100 });
  });

  test('keeps the opposite corner of a rotated element in place', () => {
    const rotated = { ...rectangle, rotation: 0.7 };
    const [resized] = drag([rotated], 'se', 40, 25);
    const [before] = boxCorners(rotated);
    const [after] = boxCorners(resized as Box & CanvasElement);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  test('scales text with its box', () => {
    expect(drag([text], 'se', 100, 0)[0]).toMatchObject({ width: 200, height: 100, fontSize: 40 });
  });

  test('scales several elements around the opposite corner', () => {
    const other = { ...rectangle, id: 'other', x: 100, y: 50 };
    expect(drag([rectangle, other], 'se', 200, 100)).toMatchObject([
      { x: 0, y: 0, width: 200, height: 100 },
      { x: 200, y: 100, width: 200, height: 100 },
    ]);
  });

  test('a line without thickness does not become invalid', () => {
    const flat = [
      { ...arrow, end: { x: 100, y: 0 } },
      { ...arrow, id: 'other', start: { x: 50, y: 0 }, end: { x: 80, y: 0 } },
    ];
    expect(drag(flat, 'se', 100, 40)[0]).toMatchObject({ end: { x: 200, y: 0 } });
  });
});

test('rotating a group turns the elements and their positions', () => {
  const pivot = { x: 0, y: 0 };
  const turned = rotateAbout(rectangle, pivot, Math.PI / 2);
  expect(turned).toMatchObject({ rotation: Math.PI / 2 });
  // The center was at (50, 25).
  expect((turned as Box).x).toBeCloseTo(-25 - 50);
  expect((turned as Box).y).toBeCloseTo(50 - 25);
});

test('translate moves both ends of an arrow', () => {
  expect(translate(arrow, 5, -5)).toMatchObject({ start: { x: 5, y: -5 }, end: { x: 105, y: 95 } });
});

test('the points of an arrow move, turn and grow with it', () => {
  const winding = { ...arrow, points: [{ x: 50, y: 0 }] };
  expect(translate(winding, 5, 10)).toMatchObject({ points: [{ x: 55, y: 10 }] });
  expect(rotateAbout(winding, { x: 0, y: 0 }, Math.PI / 2)).toMatchObject({
    points: [{ x: expect.closeTo(0), y: expect.closeTo(50) }],
  });
  // One without points does not get an empty list, which would be saved.
  expect(translate(arrow, 5, 10)).not.toHaveProperty('points');
});
