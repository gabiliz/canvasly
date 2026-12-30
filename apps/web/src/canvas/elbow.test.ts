import type { ArrowElement, BoxElement } from '@canvasly/shared';
import { describe, expect, test } from 'vitest';
import { elbow, ellipse, rectangle } from '../test-elements.ts';
import { resolveArrow } from './bindings.ts';
import { arrowHead, arrowPoints, mapArrow, shapeBounds, textOf } from './elements.ts';
import { type Bounds, distance, expandBounds, type Point } from './geometry.ts';
import { seededRandom } from './shapes.ts';

const at = (x: number, y: number): Point => ({ x, y });
const box = (id: string, x: number, y: number, width = 100, height = 60): BoxElement => ({
  ...rectangle,
  id,
  x,
  y,
  width,
  height,
});

function resolve(arrow: ArrowElement, ...boxes: BoxElement[]): ArrowElement {
  return resolveArrow(arrow, (id) => boxes.find((each) => each.id === id));
}
const pathOf = (arrow: ArrowElement, ...boxes: BoxElement[]) =>
  arrowPoints(resolve(arrow, ...boxes));

const between = (from: BoxElement, to: BoxElement, more: Partial<ArrowElement> = {}) =>
  pathOf({ ...elbow, ...more }, { ...from, id: 'from' }, { ...to, id: 'to' });

/** How the pieces go, as letters. */
const waysOf = (path: readonly Point[]) =>
  path
    .slice(1)
    .map((to, index) => {
      const from = path[index] as Point;
      if (to.x !== from.x) return to.x > from.x ? 'R' : 'L';
      return to.y > from.y ? 'D' : 'U';
    })
    .join('');

/** Every piece has a length, is exactly horizontal or vertical, and turns to a side. */
function expectRightAngles(path: readonly Point[], name = ''): void {
  expect(path.length, name).toBeGreaterThan(1);
  path.slice(1).forEach((to, index) => {
    const from = path[index] as Point;
    expect(Number.isFinite(to.x + to.y + from.x + from.y), name).toBe(true);
    expect(Number(to.x !== from.x) + Number(to.y !== from.y), name).toBe(1);
  });
  expect(waysOf(path), name).toMatch(/^([LR]([UD]|$))*$|^[UD]([LR]([UD]|$))*$/);
}

const crosses = (a: Point, b: Point, bounds: Bounds) =>
  Math.max(a.x, b.x) > bounds.minX &&
  Math.min(a.x, b.x) < bounds.maxX &&
  Math.max(a.y, b.y) > bounds.minY &&
  Math.min(a.y, b.y) < bounds.maxY;

/** The pieces that are in an element, without the one that leaves it or arrives. */
function crossed(path: readonly Point[], from: Bounds, to: Bounds): number {
  return path.slice(1).filter((b, index) => {
    const a = path[index] as Point;
    return (index > 0 && crosses(a, b, from)) || (index < path.length - 2 && crosses(a, b, to));
  }).length;
}

const gapBetween = (a: Bounds, b: Bounds) =>
  Math.max(a.minX - b.maxX, b.minX - a.maxX, a.minY - b.maxY, b.minY - a.maxY);

describe('the simplest path', () => {
  const from = box('from', 0, 0);

  test.each([
    ['next to it', box('to', 300, 0), 'R', [at(104, 30), at(296, 30)]],
    ['under it', box('to', 0, 300), 'D', [at(50, 64), at(50, 296)]],
    ['before it', box('to', -300, 0), 'L', [at(-4, 30), at(-196, 30)]],
    ['over it', box('to', 0, -300), 'U', [at(50, -4), at(50, -236)]],
    [
      'next to it and a bit lower',
      box('to', 300, 20),
      'RDR',
      [at(104, 30), at(200, 30), at(200, 50), at(296, 50)],
    ],
    ['far to a side and down', box('to', 300, 300), 'RD', [at(104, 30), at(350, 30), at(350, 296)]],
  ])('to a shape %s', (_, to, ways, points) => {
    const path = between(from, to);
    expect(waysOf(path)).toBe(ways);
    expect(path).toEqual(points.map(({ x, y }) => at(expect.closeTo(x), expect.closeTo(y))));
  });

  test('takes the shortest one with that many corners', () => {
    // From the right side it is as many corners and longer.
    const tall = box('to', 200, 300, 60, 400);
    const path = between(box('from', 0, 0, 20, 200), tall);
    expect(waysOf(path)).toBe('RD');
    expect(waysOf(between(box('from', 0, 0, 200, 20), box('to', 300, 300, 400, 60)))).toBe('DR');
  });

  test('goes under two shapes with no room between them', () => {
    const path = between(from, box('to', 110, 0));
    expect(waysOf(path)).toBe('DRU');
    expect(crossed(path, shapeBounds(from), shapeBounds(box('to', 110, 0)))).toBe(0);
  });

  test('a difference too small to see does not make a step', () => {
    for (const y of [0.3, 1e-9, -0.4]) expect(between(from, box('to', 300, y))).toHaveLength(2);
  });

  test('rounding does not decide between two paths of the same length', () => {
    const ways = new Set<string>();
    for (let step = 0; step < 200; step++)
      ways.add(waysOf(between(from, box('to', 200 + step / 7, 200 + step / 3))));
    expect([...ways]).toEqual(['RD']);
  });
});

describe('a free end', () => {
  const from = box('from', 0, 0);
  const to = (end: Point) => pathOf({ ...elbow, end, endBinding: null }, from);

  test('is reached from where it is simplest', () => {
    expect(waysOf(to(at(300, 30)))).toBe('R');
    expect(waysOf(to(at(300, 200)))).toMatch(/^(RD|DR)$/);
    expect(to(at(300, 200)).at(-1)).toEqual(at(300, 200));
    // Straight down would be too short for the head.
    expect(waysOf(to(at(300, 35)))).toBe('RDR');
  });

  test('stays where it is, and the attached one gives way', () => {
    expect(to(at(300, 30.2))).toEqual([at(104, 30.2), at(300, 30.2)]);
  });

  test('two of them, at any distance', () => {
    const free = { ...elbow, startBinding: null, endBinding: null, start: at(0, 0) };
    expect(pathOf({ ...free, end: at(200, 100) })).toEqual([at(0, 0), at(200, 0), at(200, 100)]);
    expect(pathOf({ ...free, end: at(200, 0) })).toEqual([at(0, 0), at(200, 0)]);
    expect(waysOf(pathOf({ ...free, end: at(6, 9) }))).toBe('RD');
    expect(waysOf(pathOf({ ...free, end: at(200, 5) }))).toBe('RDR');
    // The only one that cannot have a length.
    expect(pathOf({ ...free, end: at(0, 0) })).toEqual([at(0, 0), at(0, 0)]);
  });
});

const TURNS = [0, 0.2, Math.PI / 4, Math.PI / 2, -2.5];

/** Many places for two elements: every side, distances from inside of each other to far away. */
function* positions(count: number, seed: number) {
  const random = seededRandom(seed);
  const pick = <T>(from: readonly T[]) => from[Math.floor(random() * from.length)] as T;
  const element = (id: string, reach: number): BoxElement => {
    const kind = pick(['box', 'diamond', 'ellipse']);
    const size = { width: pick([0, 20, 100, 260]), height: pick([0, 20, 60, 180]) };
    const middle = at((random() * 2 - 1) * reach, (random() * 2 - 1) * reach);
    const place = { ...size, x: middle.x - size.width / 2, y: middle.y - size.height / 2 };
    const rest = { id, ...place, rotation: pick(TURNS) };
    if (kind === 'ellipse') return { ...ellipse, ...rest };
    return { ...rectangle, ...rest, ...(kind === 'diamond' && { shape: 'diamond' }) };
  };
  for (let index = 0; index < count; index++) {
    const strokeWidth = pick([1, 2, 4, 8]);
    yield {
      name: `seed ${seed}, ${index}`,
      strokeWidth,
      from: element('from', 0),
      to: element('to', pick([20, 150, 500])),
    };
  }
}

test('in any position: right angles, around both, and the same the other way around', () => {
  let apart = 0;
  for (const { name, from, to, strokeWidth } of positions(6_000, 7)) {
    const arrow = { ...elbow, strokeWidth };
    const path = pathOf(arrow, from, to);
    expectRightAngles(path, name);
    const back = pathOf({ ...arrow, startBinding: 'to', endBinding: 'from' }, from, to);
    expect([...back].reverse(), name).toEqual(path);

    const head = 14 + 2 * Math.max(0, strokeWidth - 2);
    const ends = [path.slice(0, 2), path.slice(-2)];
    for (const [a, b] of ends as [Point, Point][])
      expect(distance(a, b), name).toBeGreaterThan(head);

    const [a, b] = [shapeBounds(from), shapeBounds(to)];
    // Next to each other but not touching, there is always a way around.
    if (gapBetween(a, b) > 4.01) expect(crossed(path, a, b), name).toBe(0);
    // With all of the room that a path can need, it also keeps its distance.
    const margin = 4 + 2 * head;
    if (gapBetween(a, b) < 2 * margin) continue;
    apart++;
    const [wideA, wideB] = [a, b].map((each) => expandBounds(each, margin - 0.01)) as [
      Bounds,
      Bounds,
    ];
    expect(crossed(path, wideA, wideB), name).toBe(0);
  }
  expect(apart).toBeGreaterThan(1_000);
});

test('leaves from the middle of a side, and arrives straight, also when they are turned', () => {
  for (const { name, from, to } of positions(1_000, 11)) {
    const path = pathOf(elbow, from, to);
    for (const [end, next, element] of [
      [path[0], path[1], from],
      [path.at(-1), path.at(-2), to],
    ] as [Point, Point, BoxElement][]) {
      const middle = at(element.x + element.width / 2, element.y + element.height / 2);
      const isAcross = end.y === next.y;
      expect(Math.abs(isAcross ? end.y - middle.y : end.x - middle.x), name).toBeLessThanOrEqual(
        0.5,
      );
      // Away from the element.
      const way = isAcross ? next.x - end.x : next.y - end.y;
      const side = isAcross ? end.x - middle.x : end.y - middle.y;
      expect(way * side, name).toBeGreaterThan(0);
    }
  }
});

test('with a free end anywhere, also inside of the element of the other one', () => {
  const random = seededRandom(3);
  const inside = { from: 0 };
  for (const { name, from, strokeWidth } of positions(3_000, 5)) {
    const reach = random() < 0.5 ? 60 : 400;
    const end = at((random() * 2 - 1) * reach, (random() * 2 - 1) * reach);
    const arrow = { ...elbow, end, endBinding: null, strokeWidth };
    const path = pathOf(arrow, from);
    expectRightAngles(path, name);
    expect(path.at(-1), name).toEqual(end);
    const turned = { ...arrow, start: end, startBinding: null, endBinding: 'from' };
    expect([...pathOf(turned, from)].reverse(), name).toEqual(path);
    if (crosses(end, end, shapeBounds(from))) inside.from++;
  }
  expect(inside.from).toBeGreaterThan(100);
});

test.each([
  ['the same place', box('to', 0, 0)],
  ['one inside of the other', box('to', 30, 20, 20, 10)],
  ['the same middle', box('to', -100, -100, 300, 260)],
  ['one over a corner', box('to', 60, 40)],
  ['touching', box('to', 100, 0)],
  ['10 apart', box('to', 110, 0)],
  ['no size', box('to', 300, 80, 0, 0)],
  ['no size, inside', box('to', 50, 30, 0, 0)],
  ['very far', box('to', 1e12, -1e12)],
  ['too far for the margin to count', box('to', 1e18, 1e18)],
])('there is always a path: %s', (_, to) => {
  const path = between(box('from', 0, 0), to);
  expectRightAngles(path);
  expect(path.length).toBeLessThanOrEqual(5);
});

test('both ends on the same element go around it', () => {
  const path = pathOf({ ...elbow, endBinding: 'from' }, box('from', 0, 0));
  expectRightAngles(path);
  expect(crossed(path, shapeBounds(box('from', 0, 0)), shapeBounds(box('from', 0, 0)))).toBe(0);
});

test('the bend, the points and the head do not change it', () => {
  const [from, to] = [box('from', 0, 0), box('to', 300, 90)];
  const path = pathOf(elbow, from, to);
  const heads = { startHead: 'dot', endHead: 'bar' } as const;
  expect(pathOf({ ...elbow, bend: 2, points: [at(900, 900)], ...heads }, from, to)).toEqual(path);
});

test('nothing that is worked out is in the arrow, and a copy does not keep the path', () => {
  const [from, to] = [box('from', 0, 0), box('to', 300, 90)];
  const resolved = resolve(elbow, from, to);
  const path = arrowPoints(resolved);
  expect(Reflect.ownKeys(resolved).sort()).toEqual(Reflect.ownKeys(elbow).sort());
  expect(resolve(elbow, from, to)).toEqual(resolved);

  const moved = { ...resolved, end: at(1_000, 1_000) };
  expect(arrowPoints(moved).at(-1)).toEqual(at(1_000, 1_000));
  const shifted = mapArrow(resolved, ({ x, y }) => at(x + 5, y + 5));
  expect(arrowPoints(shifted)[0]).toEqual(at((path[0]?.x ?? 0) + 5, (path[0]?.y ?? 0) + 5));
  expect(textOf(resolved)).toBe('');
});

test.each([1, 2, 8, 30])('a head points along the last piece, %i thick', (strokeWidth) => {
  for (const { name, from, to } of positions(200, 13)) {
    const resolved = resolve({ ...elbow, strokeWidth, startHead: 'triangle' }, from, to);
    const path = arrowPoints(resolved);
    for (const [head, tip, before] of [
      ['end', path.at(-1), path.at(-2)],
      ['start', path[0], path[1]],
    ] as ['start' | 'end', Point, Point][]) {
      const [left, right] = arrowHead(resolved, head);
      const base = at((left.x + right.x) / 2, (left.y + right.y) / 2);
      const across = tip.y === before.y ? base.y - tip.y : base.x - tip.x;
      expect(Math.abs(across), name).toBeLessThan(1e-6);
      expect(distance(base, tip), name).toBeLessThan(distance(before, tip));
      expect(distance(base, before), name).toBeLessThan(distance(before, tip));
    }
  }
});
