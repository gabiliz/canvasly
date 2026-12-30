import type { BoxElement, CanvasElement } from '@canvasly/shared';
import { describe, expect, test } from 'vitest';
import { arrow, elbow, ellipse, rectangle } from '../test-elements.ts';
import { outlinePoint, resolveArrow } from './bindings.ts';
import {
  arrowHead,
  arrowPieces,
  arrowPoints,
  boxCenter,
  elementBounds,
  hitsElement,
  isLine,
  shapeBounds,
} from './elements.ts';
import { distanceToSegment } from './geometry.ts';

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

describe('a diamond', () => {
  const diamond = { ...rectangle, shape: 'diamond' } as const;

  test('is not in the corners of its box', () => {
    const [corner, side] = [
      { x: 5, y: 5 },
      { x: 30, y: 15 },
    ];
    expect(hitsElement(rectangle, corner, 0)).toBe(true);
    expect(hitsElement(diamond, corner, 0)).toBe(false);
    expect(hitsElement(diamond, INSIDE, 0)).toBe(true);
    expect(hitsElement(diamond, side, 0)).toBe(true);
    const hollow = { ...diamond, fill: 'none' };
    expect(hitsElement(hollow, INSIDE, 0)).toBe(false);
    expect(hitsElement(hollow, INSIDE, 0, true)).toBe(true);
    // In the middle of a side, and at a tip.
    expect(hitsElement(hollow, { x: 25, y: 12.5 }, 0)).toBe(true);
    expect(hitsElement(hollow, { x: 0, y: 25 }, 0)).toBe(true);
    // Not further than the reach, although the sides would meet there.
    expect(hitsElement(hollow, { x: -6, y: 25 }, 4)).toBe(false);
  });

  test('turns with its click area and its bounds', () => {
    const upright = { ...diamond, rotation: Math.PI / 2 };
    expect(hitsElement(upright, { x: 50, y: -20 }, 0)).toBe(true);
    expect(hitsElement(upright, { x: 10, y: 25 }, 0)).toBe(false);
    expect(shapeBounds(upright)).toEqual({
      minX: expect.closeTo(25),
      minY: expect.closeTo(-25),
      maxX: expect.closeTo(75),
      maxY: expect.closeTo(75),
    });
    // The corners of its box would go further.
    expect(shapeBounds({ ...diamond, rotation: Math.PI / 4 }).minX).toBeCloseTo(50 - 35.36);
  });

  test.each([
    ['towards a tip', { x: 500, y: 25 }, { x: 104, y: 25 }],
    ['towards a side', { x: 550, y: 275 }, { x: 78.58, y: 39.29 }],
    // Where a box would stop is outside.
    ['from the inside', { x: 60, y: 25 }, { x: 60, y: 25 }],
  ])('stops an arrow at its outline, %s', (_, target, expected) => {
    const point = outlinePoint(diamond, target);
    expect(point.x).toBeCloseTo(expected.x, 1);
    expect(point.y).toBeCloseTo(expected.y, 1);
  });

  test('without a height, still gives an arrow a place', () => {
    const flat = outlinePoint({ ...diamond, height: 0 }, { x: 500, y: 100 });
    expect(Number.isFinite(flat.x) && Number.isFinite(flat.y)).toBe(true);
  });
});

describe('an arrow attached to something flat', () => {
  const far = { x: 500, y: 0 };
  const kinds: BoxElement[] = [ellipse, rectangle, { ...rectangle, shape: 'diamond' }];

  test.each([0, Math.PI / 2, 1])('has a place at its end, turned by %f', (rotation) => {
    for (const kind of kinds)
      for (const size of [
        { width: 0, height: 180 },
        { width: 180, height: 0 },
        { width: 0, height: 0 },
      ]) {
        const flat = { ...kind, ...size, x: 0, y: 0, rotation };
        const { x, y } = boxCenter(flat);
        for (const target of [
          { x, y: y - 500 },
          { x: x + 500, y },
          { x: x - 300, y: y + 300 },
        ]) {
          const end = outlinePoint(flat, target);
          expect(Number.isFinite(end.x) && Number.isFinite(end.y)).toBe(true);
        }
      }
  });

  test('stops at the end of a line that points at it, also when that line is turned', () => {
    for (const kind of kinds) {
      const flat = { ...kind, x: 0, y: -90, width: 0, height: 180 };
      expect(outlinePoint(flat, { x: 0, y: -500 }).y).toBeCloseTo(-94);
      expect(outlinePoint({ ...flat, rotation: Math.PI / 2 }, far).x).toBeCloseTo(94);
    }
  });
});

describe('the heads of an arrow', () => {
  const flat = { ...arrow, end: { x: 100, y: 0 }, strokeWidth: 8 };

  test('without a choice, there is one at the end', () => {
    expect(elementBounds(arrow)).toEqual(
      elementBounds({ ...arrow, startHead: 'none', endHead: 'arrow' }),
    );
    expect(isLine(arrow)).toBe(false);
    expect(isLine({ ...arrow, endHead: 'none' })).toBe(true);
    expect(isLine({ ...arrow, startHead: 'dot', endHead: 'none' })).toBe(false);
  });

  test.each(['arrow', 'triangle', 'dot', 'bar'] as const)(
    'a %s is part of the bounds and can be hit, at both ends',
    (head) => {
      const both = { ...flat, startHead: head, endHead: head };
      expect(elementBounds(both).minY).toBeLessThan(-8);
      expect(elementBounds({ ...flat, endHead: 'none' }).minY).toBe(-4);
      const beside = head === 'dot' ? 9 : head === 'bar' ? 0 : 20;
      for (const x of [beside, 100 - beside]) {
        expect(hitsElement(both, { x, y: 9 }, 0)).toBe(true);
        expect(hitsElement({ ...flat, endHead: 'none' }, { x, y: 9 }, 0)).toBe(false);
      }
    },
  );

  test('point where the line comes from, also through points', () => {
    const winding = {
      ...flat,
      startHead: 'triangle',
      points: [
        { x: 0, y: 80 },
        { x: 100, y: -80 },
      ],
    } as const;
    // It leaves downwards, so its head points up, and it arrives going down.
    for (const { y } of arrowHead(winding, 'start')) expect(y).toBeGreaterThan(0);
    for (const { y } of arrowHead(winding, 'end')) expect(y).toBeLessThan(0);
  });

  test('a filled one faces where the line goes into it, also in a tight curve', () => {
    const tight = { ...flat, endHead: 'triangle', points: [{ x: 60, y: -60 }] } as const;
    const [left, right] = arrowHead(tight);
    const base = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
    const line = arrowPoints(tight);
    const away = line.map((to, index) => distanceToSegment(base, line[index - 1] ?? to, to));
    expect(Math.min(...away)).toBeLessThan(0.1);
  });

  test('two of them never meet on a short arrow', () => {
    const short = { ...flat, end: { x: 20, y: 0 }, startHead: 'triangle' } as const;
    for (const { x } of arrowHead(short, 'start')) expect(x).toBeLessThanOrEqual(10);
    for (const { x } of arrowHead(short, 'end')) expect(x).toBeGreaterThanOrEqual(10);
  });
});

describe('an arrow with right angles', () => {
  const shapes = [
    { ...rectangle, id: 'from' },
    { ...rectangle, id: 'to', x: 110 },
  ];
  // The two are 10 apart, so it goes under them.
  const under = resolveArrow(elbow, (id) => shapes.find((each) => each.id === id));

  test('takes all of its path, and not only what is between its ends', () => {
    expect(arrowPoints(under)).toHaveLength(4);
    expect(shapeBounds(under)).toEqual({ minX: 50, minY: 54, maxX: 160, maxY: 70 });
    expect(elementBounds(under).maxY).toBe(71);
    expect(hitsElement(under, { x: 100, y: 70 }, 0)).toBe(true);
    expect(hitsElement(under, { x: 100, y: 54 }, 4)).toBe(false);
  });

  test('has no piece to bend, and its bend and points do not count', () => {
    expect(arrowPieces(under)).toEqual([]);
    const more = { ...under, bend: 2, points: [{ x: 900, y: 900 }] };
    expect(shapeBounds(more).maxX).toBeLessThan(200);
    expect(isLine({ ...more, endHead: 'none' })).toBe(true);
  });
});
