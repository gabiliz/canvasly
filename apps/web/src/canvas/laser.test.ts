import { awarenessStateSchema, MAX_LASER_POINTS } from '@canvasly/shared';
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import { distance, distanceToSegment, type Point } from './geometry.ts';
import { LASER_DURATION, Laser } from './laser.ts';
import { curveThrough, LaserTrail } from './laser-trail.ts';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const pointAt = (x: number): Point => ({ x, y: 0 });

describe('the contract', () => {
  const state = {
    user: { id: '5b1f8a52-6c1e-4b8e-9d4c-2f1f3f0e7a11', name: 'Ana' },
    cursor: null,
    view: { x: 0, y: 0, zoom: 1 },
  };
  const accepts = (laser: unknown) => awarenessStateSchema.safeParse({ ...state, laser }).success;

  test('the trail is optional, and has up to 32 points', () => {
    expect(awarenessStateSchema.parse(state)).toEqual(state);
    expect(MAX_LASER_POINTS).toBe(32);
    expect(accepts([])).toBe(true);
    expect(accepts(Array.from({ length: 32 }, (_, x) => pointAt(x)))).toBe(true);
    expect(accepts(Array.from({ length: 33 }, (_, x) => pointAt(x)))).toBe(false);
  });

  test.each([
    ['null', null],
    ['one point', pointAt(1)],
    ['a point without y', [{ x: 1 }]],
    ['text', [{ x: '1', y: 0 }]],
    ['infinity', [{ x: Number.POSITIVE_INFINITY, y: 0 }]],
    ['no number', [{ x: Number.NaN, y: 0 }]],
  ])('%s is not a trail', (_, laser) => {
    expect(accepts(laser)).toBe(false);
  });
});

describe('the points', () => {
  test('each one stays for its own second, and the listeners know when one goes', () => {
    const laser = new Laser();
    const listener = vi.fn();
    laser.subscribe(listener);
    laser.add([pointAt(1)], 1);
    vi.advanceTimersByTime(LASER_DURATION / 2);
    laser.add([pointAt(2)], 1);
    expect(listener).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(LASER_DURATION / 2 - 50);
    expect(laser.points).toEqual([pointAt(1), pointAt(2)]);
    vi.advanceTimersByTime(100);
    expect(laser.points).toEqual([pointAt(2)]);
    expect(listener).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(LASER_DURATION);
    expect(laser.points).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('releasing the button after the trail is gone does not bring a dot', () => {
    const laser = new Laser();
    laser.add([pointAt(1), pointAt(2)], 1);
    vi.advanceTimersByTime(2 * LASER_DURATION);
    const listener = vi.fn();
    laser.subscribe(listener);
    laser.add([pointAt(2)], 1);
    expect(laser.points).toEqual([]);
    expect(listener).not.toHaveBeenCalled();
    // But a new press there does, and so does moving on.
    laser.clear();
    laser.add([pointAt(2)], 1);
    laser.add([pointAt(3)], 1);
    expect(laser.points).toEqual([pointAt(2), pointAt(3)]);
  });

  test('clearing stops the frames, and clearing nothing tells nobody', () => {
    const laser = new Laser();
    laser.add([pointAt(1)], 1);
    laser.clear();
    expect(laser.points).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    const listener = vi.fn();
    laser.subscribe(listener);
    laser.clear();
    expect(listener).not.toHaveBeenCalled();
  });

  test.each([
    [0.02, { x: 123, y: 988 }],
    [1, { x: 123.5, y: 987.7 }],
    [16, { x: 123.46, y: 987.65 }],
  ])('at a zoom of %f, only the digits that can be seen are kept', (zoom, expected) => {
    const laser = new Laser();
    laser.add([{ x: 123.456789, y: 987.654321 }], zoom);
    expect(laser.points).toEqual([expected]);
  });

  /** One second of a movement, as a mouse of 500 Hz sends it: 8 points in each frame. */
  function draw(path: (time: number) => Point): Laser {
    const laser = new Laser();
    for (let frame = 0; frame < 60; frame++) {
      const points = Array.from({ length: 8 }, (_, each) => path((frame + each / 8) / 60));
      laser.add(points, 1);
      vi.advanceTimersByTime(16);
    }
    return laser;
  }

  /** The furthest that the movement is from the lines, in pixels. */
  function error(path: (time: number) => Point, lines: readonly Point[]): number {
    const truth = Array.from({ length: 1_000 }, (_, index) => path((index / 1_000) * (59 / 60)));
    return Math.max(
      ...truth.map((point) =>
        Math.min(
          ...lines.slice(1).map((end, index) => {
            const start = lines[index] as Point;
            return distanceToSegment(point, start, end);
          }),
        ),
      ),
    );
  }

  /** Two turns in a second, 1,000 pixels wide in all: about 3,100 pixels of trail. */
  const circles = (time: number): Point => ({
    x: 500 + 250 * Math.cos(time * 4 * Math.PI),
    y: 400 + 250 * Math.sin(time * 4 * Math.PI),
  });

  test('32 of them cover a second, and a fast curve does not become a polygon', () => {
    const { points } = draw(circles);
    expect(points).toHaveLength(MAX_LASER_POINTS);
    expect(points[0]).toEqual({ x: 750, y: 400 });
    const curve = curveThrough(points).flatMap(({ d }) => sample(d));
    expect(error(circles, points)).toBeGreaterThan(7);
    expect(error(circles, curve)).toBeLessThan(5);
  });

  test('the corners of a zigzag stay', () => {
    const zigzag = (time: number): Point => {
      const along = (time * 8) % 2;
      return { x: 300 + time * 500, y: 300 + 200 * (along < 1 ? along : 2 - along) };
    };
    const { points } = draw(zigzag);
    for (let corner = 1; corner <= 7; corner++) {
      const at = zigzag(corner / 8);
      expect(Math.min(...points.map((point) => distance(point, at)))).toBeLessThan(6);
    }
  });
});

/** Points on a Bézier curve, from the text of its path. */
function sample(d: string): Point[] {
  const [x0, y0, x1, y1, x2, y2, x3, y3] = (d.match(/-?[\d.]+/g) ?? []).map(Number) as number[];
  const bezier = (t: number, a = 0, b = 0, c = 0, e = 0) =>
    (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t ** 2 * c + t ** 3 * e;
  return Array.from({ length: 11 }, (_, step) => ({
    x: bezier(step / 10, x0, x1, x2, x3),
    y: bezier(step / 10, y0, y1, y2, y3),
  }));
}

describe('what is drawn', () => {
  const camera = { x: 10, y: 0, zoom: 2 };
  const widths = ({ node }: LaserTrail) =>
    [...node.children].map((path) => Number(path.getAttribute('stroke-width')));

  function drawTrail(points: readonly Point[], reduced = false): LaserTrail {
    vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const trail = new LaserTrail('#d32f2f');
    trail.draw(points, camera);
    return trail;
  }

  test('it is where the board is, and as wide at any zoom', () => {
    const trail = drawTrail([pointAt(10), pointAt(60)]);
    const [path] = trail.node.children;
    expect(path?.getAttribute('d')).toMatch(/^M0.0 0.0C.* 100.0 0.0$/);
    expect(widths(trail)).toEqual([6]);
    trail.draw([pointAt(10), pointAt(60)], { ...camera, zoom: 1 });
    expect(path?.getAttribute('d')).toMatch(/ 50.0 0.0$/);
    expect(widths(trail)).toEqual([6]);
  });

  test('it fades towards the oldest point, but not for people who ask for less motion', () => {
    const points = [10, 20, 30, 40].map(pointAt);
    expect(widths(drawTrail(points))).toEqual([2, 4, 6]);
    expect(widths(drawTrail(points, true))).toEqual([6, 6, 6]);
  });

  test('a click is a dot, and what is gone is not left behind', () => {
    const trail = drawTrail([10, 20, 30].map(pointAt));
    trail.draw([pointAt(30)], camera);
    expect([...trail.node.children].map((path) => path.getAttribute('d'))).toEqual([
      'M40.0 0.0L40.0 0.0',
    ]);
    trail.draw([], camera);
    expect(trail.node.children).toHaveLength(0);
  });
});
