import type { ArrowElement } from '@canvasly/shared';
import { describe, expect, test, vi } from 'vitest';
import { arrow, elbow, rectangle } from '../test-elements.ts';
import { arrowLabel, arrowMiddle, boundsWithText, labelGap } from './arrow-label.ts';
import { resolveArrow } from './bindings.ts';
import * as elements from './elements.ts';
import { arrowPoints, elementBounds, mapArrow } from './elements.ts';
import { distance, type Point } from './geometry.ts';
import type { MeasureText } from './text.ts';

/** Every character is as wide as half of the size, which is 10 for the usual one. */
const measure: MeasureText = (line, fontSize) => (line.length * fontSize) / 2;
const at = (x: number, y: number): Point => ({ x, y });
const flat: ArrowElement = { ...arrow, end: at(300, 0) };

const lengthOf = (points: readonly Point[]) =>
  points.reduce((total, point, index) => total + distance(points[index - 1] ?? point, point), 0);

/** How much of the path is before the place that is closest to this point. */
function lengthUntil(points: readonly Point[], place: Point): number {
  let walked = 0;
  let best = { away: Number.POSITIVE_INFINITY, length: 0 };
  points.forEach((to, index) => {
    const from = points[index - 1] ?? to;
    for (let step = 0; step <= 200; step++) {
      const share = step / 200;
      const here = at(from.x + (to.x - from.x) * share, from.y + (to.y - from.y) * share);
      const away = distance(here, place);
      if (away < best.away) best = { away, length: walked + distance(from, here) };
    }
    walked += distance(from, to);
  });
  expect(best.away).toBeLessThan(1);
  return best.length;
}

describe('the middle of an arrow', () => {
  test('of a straight one, in any direction', () => {
    expect(arrowMiddle(flat)).toEqual(at(150, 0));
    expect(arrowMiddle({ ...arrow, start: at(100, 80), end: at(-20, 0) })).toEqual(at(40, 40));
  });

  test('of a curve, which is on it and not between its ends', () => {
    const middle = arrowMiddle({ ...flat, bend: 0.5 });
    expect(middle.x).toBeCloseTo(150);
    expect(middle.y).toBeCloseTo(150);
  });

  test('of an arrow with points, by length and not by how many there are', () => {
    // All of the points are close to its start.
    const winding = { ...flat, points: [at(10, 20), at(20, -20), at(30, 20)] };
    const path = arrowPoints(winding);
    const middle = arrowMiddle(winding);
    expect(middle.x).toBeGreaterThan(60);
    expect(lengthUntil(path, middle) / lengthOf(path)).toBeCloseTo(0.5, 1);
  });

  test('of right angles with pieces of other lengths, only from the points of the path', () => {
    const path = [at(0, 0), at(20, 0), at(20, 100), at(320, 100), at(320, 90)];
    const spy = vi.spyOn(elements, 'arrowPoints').mockReturnValue(path);
    // It is 430 long. The first two pieces are 120, so 95 of the third one is left.
    expect(arrowMiddle({ ...arrow, bend: 3, points: [at(-500, -500)] })).toEqual(at(115, 100));
    spy.mockReturnValue([at(0, 0), at(0, 40), at(40, 40)]);
    expect(arrowMiddle(arrow)).toEqual(at(0, 40));
    spy.mockRestore();
  });

  test('of an arrow without a length', () => {
    expect(arrowMiddle({ ...arrow, start: at(7, 8), end: at(7, 8) })).toEqual(at(7, 8));
    // Some of its pieces have none.
    expect(arrowMiddle({ ...flat, points: [at(0, 0), at(0, 0)] }).x).toBeGreaterThan(100);
  });
});

describe('the text of an arrow', () => {
  test('is centered on its middle', () => {
    expect(arrowLabel({ ...flat, text: 'yes' }, measure)).toEqual({
      lines: ['yes'],
      fontSize: 20,
      x: 150,
      y: -12.5,
      width: 30,
      height: 25,
    });
  });

  test('breaks at the same place whatever the length of the arrow', () => {
    const text = 'one two three four five six seven';
    const lines = ['one two three four five ', 'six seven'].map((line) => line.trimEnd());
    for (const end of [at(1, 1), at(300, 0), at(5_000, 0)])
      expect(arrowLabel({ ...flat, end, text }, measure).lines).toEqual(lines);
  });

  test('moves with the arrow', () => {
    const labeled = { ...flat, text: 'yes', bend: 0.3 };
    const moved = mapArrow(labeled, ({ x, y }) => at(x + 40, y + 60));
    const [before, after] = [labeled, moved].map((each) => arrowLabel(each, measure));
    expect(after?.x).toBeCloseTo((before?.x ?? 0) + 40);
    expect(after?.y).toBeCloseTo((before?.y ?? 0) + 60);
  });

  test('is measured again for another font, and not for another place', () => {
    const count = vi.fn(measure);
    const labeled = { ...flat, text: 'yes or no' };
    arrowLabel(labeled, count);
    const first = count.mock.calls.length;
    // An attached arrow is a new object each time that its shapes move.
    for (let x = 0; x < 50; x++) arrowLabel({ ...labeled, start: at(x, 0) }, count);
    expect(count).toHaveBeenCalledTimes(first);
    const wider: MeasureText = (line, fontSize) => line.length * fontSize;
    expect(arrowLabel(labeled, wider).width).toBe(180);
    expect(arrowLabel({ ...labeled, fontSize: 40 }, count).width).toBe(180);
  });

  test('the lines that are kept have a limit, and the ones in use stay', () => {
    const count = vi.fn(measure);
    const used = { ...flat, text: 'used' };
    for (let index = 0; index < 5_000; index++) {
      arrowLabel({ ...flat, text: `other ${index}` }, count);
      if (index % 1_000 === 0) arrowLabel({ ...used }, count);
    }
    count.mockClear();
    arrowLabel({ ...used }, count);
    expect(count).not.toHaveBeenCalled();
    arrowLabel({ ...flat, text: 'other 0' }, count);
    expect(count).toHaveBeenCalled();
  });
});

test('there is a gap only for a text, and the bounds have room for it', () => {
  for (const text of [undefined, '']) {
    expect(labelGap({ ...flat, text } as ArrowElement, measure)).toBeNull();
    expect(boundsWithText({ ...flat, text } as ArrowElement, measure)).toEqual(elementBounds(flat));
  }
  const short = { ...arrow, end: at(20, 0), text: 'longer than it' };
  const gap = labelGap(short, measure);
  expect(gap).toEqual({ minX: 10 - 76, maxX: 10 + 76, minY: -18.5, maxY: 18.5 });
  expect(boundsWithText(short, measure)).toMatchObject({ minX: -66, maxX: 86 });
});

test('the text of an arrow with right angles is in the middle of its path', () => {
  const box = { ...rectangle, width: 100, height: 100 };
  const shapes = [
    { ...box, id: 'from' },
    { ...box, id: 'to', x: 300, y: 40 },
  ];
  const labeled = resolveArrow({ ...elbow, text: 'yes' }, (id) => shapes.find((e) => e.id === id));
  expect(arrowMiddle(labeled)).toEqual(at(200, 70));
  expect(arrowLabel(labeled, measure)).toMatchObject({ x: 200, y: 70 - 12.5 });
});
