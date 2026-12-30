import { boardSettingsSchema } from '@canvasly/shared';
import { expect, test } from 'vitest';
import { arrow, ellipse, rectangle } from '../test-elements.ts';
import { lookOf, type PathSink, tracePath, traceSketch } from './shapes.ts';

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
