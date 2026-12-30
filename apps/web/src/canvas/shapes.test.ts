import { type ArrowElement, boardSettingsSchema } from '@canvasly/shared';
import { describe, expect, test } from 'vitest';
import { arrow, elbow, ellipse, rectangle } from '../test-elements.ts';
import { resolveArrow } from './bindings.ts';
import { arrowPoints } from './elements.ts';
import { distanceToSegment } from './geometry.ts';
import { lookOf, type PathSink, traceArrowLine, tracePath, traceSketch } from './shapes.ts';

/** Remembers where a path goes. */
class Recorder implements PathSink {
  readonly points: { x: number; y: number }[] = [];
  lines = 0;
  moveTo(x: number, y: number) {
    this.points.push({ x, y });
    this.lines++;
  }
  lineTo(x: number, y: number) {
    this.points.push({ x, y });
  }
  quadraticCurveTo(_controlX: number, _controlY: number, x: number, y: number) {
    this.points.push({ x, y });
  }
  bezierCurveTo(...[, , , , x, y]: Parameters<PathSink['bezierCurveTo']>) {
    this.points.push({ x, y });
  }
  rect() {}
  ellipse() {}
  closePath() {}
}

const look = { sketch: true, radius: 0, codeRadius: 0 };
const sketch = (element: Parameters<typeof traceSketch>[1], radius = 0) => {
  const path = new Recorder();
  traceSketch(path, element, { ...look, radius });
  return path;
};

test('boards from before there was a choice look as they did', () => {
  expect(lookOf(boardSettingsSchema.parse({}))).toEqual({
    sketch: false,
    radius: 0,
    codeRadius: 6,
  });
});

test('a sketch is the same every time, and another one for another element', () => {
  expect(sketch(rectangle).points).toEqual(sketch({ ...rectangle }).points);
  expect(sketch(rectangle).points).not.toEqual(sketch({ ...rectangle, id: 'other' }).points);
});

test('moving a sketch moves its lines and does not draw it again', () => {
  const before = sketch(rectangle).points;
  const after = sketch({ ...rectangle, x: 1_000 }).points;
  after.forEach((point, index) => {
    expect(point.x - 1_000).toBeCloseTo(before[index]?.x ?? Number.NaN);
    expect(point.y).toBeCloseTo(before[index]?.y ?? Number.NaN);
  });
});

test.each([
  ['a rectangle', rectangle, 0],
  ['a rounded rectangle', rectangle, 12],
  ['an ellipse', ellipse, 0],
  ['an arrow', arrow, 0],
] as const)('the lines of %s stay close to it', (_, element, radius) => {
  const { points } = sketch(element, radius);
  const height = element.type === 'arrow' ? 100 : 50;
  for (const { x, y } of points) {
    expect(x).toBeGreaterThan(-6);
    expect(x).toBeLessThan(106);
    expect(y).toBeGreaterThan(-6);
    expect(y).toBeLessThan(height + 6);
  }
});

test('dashes are drawn once, because a second line would fill the gaps', () => {
  expect(sketch(rectangle).lines).toBe(8);
  expect(sketch({ ...rectangle, dash: 'dashed' }).lines).toBe(4);
});

test('corners are never rounder than half of the shape', () => {
  const path = new Recorder();
  tracePath(path, { ...rectangle, height: 20 }, { ...look, radius: 32 });
  expect(path.points[0]).toEqual({ x: 10, y: 0 });
});

test.each([
  // Boards from before there was a choice.
  [undefined, 0, 6],
  ['square', 0, 0],
  ['soft', 12, 12],
  ['round', 32, 16],
] as const)('with %s corners, shapes get %d and code gets %d', (corners, radius, codeRadius) => {
  const chosen = lookOf(boardSettingsSchema.parse({ corners }));
  expect(chosen).toMatchObject({ radius, codeRadius });
  const code = {
    ...rectangle,
    type: 'code',
    text: '',
    fontSize: 16,
    language: 'json',
    theme: 'dark',
  } as const;
  const path = new Recorder();
  tracePath(path, code, chosen);
  // Square corners are a plain rectangle, which has no curves.
  expect(path.points[0]).toEqual(codeRadius === 0 ? undefined : { x: codeRadius, y: 0 });
});

const diamond = { ...rectangle, shape: 'diamond' } as const;

test('a diamond touches the middle of each side of its box', () => {
  const path = new Recorder();
  tracePath(path, diamond, look);
  expect(path.points).toEqual([
    { x: 50, y: 0 },
    { x: 100, y: 25 },
    { x: 50, y: 50 },
    { x: 0, y: 25 },
    { x: 50, y: 0 },
  ]);
});

test.each([
  // Half of the radius, and never more than 12% of a side.
  ['soft', 12, 300, 6],
  ['round', 32, 300, 16],
  ['soft', 12, 40, 0.12 * Math.hypot(20, 20)],
  ['round', 32, 40, 0.12 * Math.hypot(20, 20)],
])('%s corners (%d) of a diamond of %d take %d of each side', (_, radius, size, cut) => {
  const path = new Recorder();
  tracePath(path, { ...diamond, width: size, height: size }, { ...look, radius });
  const half = size / 2;
  const along = cut / Math.SQRT2;
  const [from, to] = path.points;
  expect(from).toEqual({ x: expect.closeTo(half + along), y: expect.closeTo(along) });
  expect(to).toEqual({ x: expect.closeTo(size - along), y: expect.closeTo(half - along) });
});

test.each([0, 12, 32])(
  'a diamond drawn by hand stays close to it, with corners of %d',
  (radius) => {
    const { points } = sketch(diamond, radius);
    for (const { x, y } of points)
      expect(Math.abs(x - 50) / 50 + Math.abs(y - 25) / 25).toBeLessThan(1.25);
    // With square corners each side is a line, and with others the pen is not lifted.
    expect(sketch(diamond, radius).lines).toBe(radius === 0 ? 8 : 2);
    expect(points).not.toEqual(sketch(rectangle, radius).points);
  },
);

test.each([
  ['a straight line', {}],
  ['a curve', { bend: 0.4 }],
  ['a line with points', { points: [{ x: 90, y: 0 }] }],
])('%s stops inside a filled head, and does not move', (_, more) => {
  const plain = { ...arrow, ...more, strokeWidth: 8 };
  for (const head of ['triangle', 'dot'] as const) {
    const path = new Recorder();
    traceArrowLine(path, { ...plain, startHead: head, endHead: head });
    const line = arrowPoints(plain);
    for (const { x, y } of path.points) {
      // More than half of the width, because the line has round ends.
      expect(Math.hypot(x, y)).toBeGreaterThan(4);
      expect(Math.hypot(x - 100, y - 100)).toBeGreaterThan(4);
      const away = line.map((to, index) => distanceToSegment({ x, y }, line[index - 1] ?? to, to));
      expect(Math.min(...away)).toBeLessThan(0.2);
    }
  }
});

test('drawn by hand, a line does not go past a bar', () => {
  const flat = { ...arrow, end: { x: 100, y: 0 }, startHead: 'bar', endHead: 'bar' } as const;
  for (let index = 0; index < 50; index++)
    for (const { x } of sketch({ ...flat, id: `${index}` }).points) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(100);
    }
});

describe('right angles', () => {
  /** From (0, 0) to (200, step), in three pieces, between two shapes that are 208 apart. */
  const stepped = (step: number, more: Partial<ArrowElement> = {}): ArrowElement =>
    resolveArrow({ ...elbow, ...more }, (id) => ({
      ...rectangle,
      x: id === 'from' ? -104 : 204,
      y: id === 'from' ? -60 : step - 60,
      height: 120,
    }));

  test('without round corners, only passes through its corners', () => {
    const path = new Recorder();
    traceArrowLine(path, stepped(10));
    expect(path.points).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 10 },
      { x: 200, y: 10 },
    ]);
  });

  test.each([
    [12, 80, 12],
    // Never more than half of the piece next to it, or than what people can click.
    [12, 10, 5],
    [32, 80, 40],
  ])('corners of %d on a piece of %d take at most %d', (radius, step, most) => {
    const path = new Recorder();
    traceArrowLine(path, stepped(step), { ...look, radius });
    const taken = path.points
      .filter(({ x }) => x === 100)
      .map(({ y }) => Math.min(Math.abs(y), Math.abs(y - step)));
    expect(taken).toHaveLength(2);
    for (const each of taken) {
      expect(each).toBeGreaterThan(0);
      expect(each).toBeLessThanOrEqual(most);
    }
  });

  test('a corner leaves the head its room', () => {
    // The last piece is 20, and its head takes 14.
    const short = { ...arrow, route: 'elbow', end: { x: 100, y: 20 } } as const;
    const path = new Recorder();
    traceArrowLine(path, short, { ...look, radius: 32 });
    expect(Math.min(...path.points.filter(({ x }) => x === 100).map(({ y }) => y))).toBeCloseTo(6);
  });

  test.each([0, 32])('by hand, stays close to the path, with corners of %d', (radius) => {
    for (const more of [{}, { startHead: 'bar', endHead: 'triangle' }] as const) {
      const element = stepped(80, more);
      const line = arrowPoints(element);
      const { points, lines } = sketch(element, radius);
      for (const point of points) {
        const away = line.map((to, index) => distanceToSegment(point, line[index - 1] ?? to, to));
        expect(Math.min(...away)).toBeLessThan(6);
      }
      // Twice, and with square corners each piece is a line.
      expect(lines).toBe(radius === 0 ? 6 : 2);
    }
  });

  test('a filled head covers the end of the line, which does not turn', () => {
    const path = new Recorder();
    traceArrowLine(path, stepped(80, { startHead: 'dot', endHead: 'triangle', strokeWidth: 8 }));
    const [first, , , last] = path.points;
    expect(first?.y).toBe(0);
    expect(first?.x).toBeGreaterThan(8);
    expect(last?.y).toBe(80);
    expect(last?.x).toBeLessThan(180);
  });
});
