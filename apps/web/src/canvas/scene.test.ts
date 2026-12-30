import type { ArrowElement, CanvasElement } from '@canvasly/shared';
import { describe, expect, test } from 'vitest';
import { arrow, elbow, ellipse, frame, rectangle } from '../test-elements.ts';
import { createDemoScene } from './demo-scene.ts';
import { arrowPoints, elementBounds, hitsElement } from './elements.ts';
import type { Bounds } from './geometry.ts';
import { Scene } from './scene.ts';

describe('hitsElement', () => {
  test('a rectangle includes its corners and an ellipse does not', () => {
    expect(hitsElement(rectangle, { x: 2, y: 2 }, 0)).toBe(true);
    expect(hitsElement(ellipse, { x: 2, y: 2 }, 0)).toBe(false);
    expect(hitsElement(ellipse, { x: 50, y: 25 }, 0)).toBe(true);
  });

  test('an arrow is hit along its line and head, not across its box', () => {
    expect(hitsElement(arrow, { x: 50, y: 50 }, 0)).toBe(true);
    expect(hitsElement(arrow, { x: 80, y: 20 }, 0)).toBe(false);
    expect(hitsElement(arrow, { x: 87, y: 95 }, 1)).toBe(true);
  });

  test('a rotated element is hit where it is drawn', () => {
    const upright = { ...rectangle, rotation: Math.PI / 2 };
    expect(hitsElement(upright, { x: 50, y: -20 }, 0)).toBe(true);
    expect(hitsElement(upright, { x: 5, y: 25 }, 0)).toBe(false);
  });

  test('the tolerance reaches past the edge', () => {
    expect(hitsElement(rectangle, { x: 105, y: 25 }, 0)).toBe(false);
    expect(hitsElement(rectangle, { x: 105, y: 25 }, 5)).toBe(true);
  });
});

test('bounds include the stroke, and the head of a horizontal arrow', () => {
  expect(elementBounds(rectangle)).toEqual({ minX: -1, minY: -1, maxX: 101, maxY: 51 });
  const flat = elementBounds({ ...arrow, end: { x: 100, y: 0 } });
  expect(flat.minY).toBeLessThan(-5);
  expect(flat.maxY).toBeGreaterThan(5);
});

describe('Scene', () => {
  const elements = createDemoScene(2_000);
  const scene = new Scene(elements);
  const areas: Bounds[] = [
    { minX: 0, minY: 0, maxX: 1_280, maxY: 720 },
    { minX: 3_000, minY: 2_000, maxX: 3_050, maxY: 2_050 },
    { minX: -500, minY: -500, maxX: -100, maxY: -100 },
    { minX: -1e6, minY: -1e6, maxX: 1e6, maxY: 1e6 },
  ];

  test.each(areas)('query matches a full scan, in paint order: %o', (area) => {
    const expected = elements.filter((element) => {
      const bounds = elementBounds(element);
      return (
        bounds.minX <= area.maxX &&
        bounds.maxX >= area.minX &&
        bounds.minY <= area.maxY &&
        bounds.maxY >= area.minY
      );
    });
    expect(scene.query(area)).toEqual(expected);
  });

  test('hitTest matches a full scan', () => {
    let hits = 0;
    for (let i = 0; i < 500; i++) {
      const point = { x: (i * 137) % 9_000, y: (i * 61) % 6_000 };
      const expected = elements.findLast((element) => hitsElement(element, point, 3)) ?? null;
      expect(scene.hitTest(point, 3)).toBe(expected);
      if (expected) hits++;
    }
    expect(hits).toBeGreaterThan(50);
  });

  test('hitTest returns the element on top, and looks through empty corners', () => {
    const stacked = new Scene([
      { ...ellipse, z: 2 },
      { ...rectangle, z: 1 },
    ]);
    expect(stacked.hitTest({ x: 50, y: 25 })?.id).toBe('ellipse');
    expect(stacked.hitTest({ x: 2, y: 2 })?.id).toBe('rectangle');
    expect(stacked.hitTest({ x: 500, y: 500 })).toBeNull();
  });

  test('an empty scene has no bounds and no hits', () => {
    const empty = new Scene([]);
    expect(empty.bounds).toBeNull();
    expect(empty.hitTest({ x: 0, y: 0 })).toBeNull();
  });

  test('stays correct after adding, changing and removing elements', () => {
    const changing = new Scene(elements);
    const moved = elements
      .slice(0, 50)
      .map((element) =>
        element.type === 'arrow' ? element : { ...element, x: element.x + 5_000 },
      );
    changing.apply(moved, ['demo-60', 'demo-61']);
    const rebuilt = new Scene([...moved, ...elements.slice(50, 60), ...elements.slice(62)]);
    const everything = { minX: -1e6, minY: -1e6, maxX: 1e6, maxY: 1e6 };
    expect(changing.query(everything)).toEqual(rebuilt.query(everything));
    const corner = { minX: 5_000, minY: 0, maxX: 6_000, maxY: 500 };
    expect(changing.query(corner)).toEqual(rebuilt.query(corner));
  });

  test('stays correct when most elements change, on every search and after small changes', () => {
    const changing = new Scene(elements);
    const moved = elements.map((element) =>
      element.type === 'arrow' ? element : { ...element, x: element.x + 5_000 },
    );
    changing.apply(moved);
    const last = moved.map((element, index) =>
      index === 0 && element.type !== 'arrow' ? { ...element, x: 0 } : element,
    );
    // Before the index is built again, and then after.
    changing.apply(last.slice(0, 1), ['demo-60']);
    const expected = new Scene(last.filter(({ id }) => id !== 'demo-60'));
    for (let search = 0; search < 3; search++)
      for (const area of areas) expect(changing.query(area)).toEqual(expected.query(area));
    changing.apply(elements.slice(0, 1));
    expected.apply(elements.slice(0, 1));
    for (const area of areas) expect(changing.query(area)).toEqual(expected.query(area));
  });

  test('an attached arrow ends at the outline and follows the element', () => {
    const attached = { ...arrow, start: { x: 300, y: 25 }, endBinding: 'rectangle' };
    const bound = new Scene([rectangle, attached]);
    // The outline is at x = 100, and the arrow stops a little before it.
    expect(bound.get('arrow')).toMatchObject({ end: { x: 104, y: 25 } });

    bound.apply([{ ...rectangle, x: 50 }]);
    expect(bound.get('arrow')).toMatchObject({ end: { x: 154, y: 25 } });
    expect(bound.hitTest({ x: 130, y: 25 })?.id).toBe('rectangle');

    bound.apply([], ['rectangle']);
    expect(bound.get('arrow')).toMatchObject({ end: attached.end });
  });
});

test('knows the groups, through every change', () => {
  const one = (id: string) => ({ ...rectangle, id, groupId: 'one' });
  const scene = new Scene([one('a'), one('b'), { ...rectangle, id: 'c' }]);
  const groupOf = (id: string) => [...scene.groupOf(id)].sort();
  expect(groupOf('a')).toEqual(['a', 'b']);
  expect(groupOf('c')).toEqual(['c']);
  scene.apply([one('c')], ['a']);
  expect(groupOf('b')).toEqual(['b', 'c']);
  expect(groupOf('a')).toEqual(['a']);
  scene.apply([{ ...one('b'), groupId: null }]);
  expect(groupOf('c')).toEqual(['c']);
  expect(scene.hasGroups).toBe(true);
  scene.apply([], ['c']);
  expect(scene.hasGroups).toBe(false);
});

describe('an arrow with right angles', () => {
  const from = { ...rectangle, id: 'from' };
  const to = { ...rectangle, id: 'to', x: 400, y: 300 };
  const pathIn = (scene: Scene) => arrowPoints(scene.get('elbow') as ArrowElement);

  test('has the same path in the scene of the worker, which gets a copy of each change', () => {
    const [here, there] = [new Scene(), new Scene()];
    const apply = (changed: CanvasElement[]) => {
      here.apply(changed);
      there.apply(structuredClone(changed));
      expect(pathIn(there)).toEqual(pathIn(here));
    };
    apply([from, to, elbow]);
    apply([{ ...to, x: -500 }]);
    apply([{ ...to, rotation: 1 }]);
    // What a gesture gives is an arrow that was on the screen.
    apply([{ ...(here.get('elbow') as ArrowElement), endBinding: null, end: { x: 9, y: 400 } }]);
    expect(pathIn(here).at(-1)).toEqual({ x: 9, y: 400 });
  });

  test('is found where its line is', () => {
    const scene = new Scene([from, { ...from, id: 'to', x: 110 }, elbow]);
    const found = scene.query({ minX: 100, minY: 65, maxX: 105, maxY: 75 });
    expect(found.map(({ id }) => id)).toEqual(['elbow']);
  });

  test('stays as it is in a scene for what is already resolved', () => {
    const scene = new Scene([from, to, elbow]);
    const shown = scene.get('elbow') as ArrowElement;
    expect(new Scene([shown], undefined, true).get('elbow')).toBe(shown);
  });
});

test('knows the frames and who says one, through every change', () => {
  const inside = { ...rectangle, id: 'inside', frameId: 'frame' };
  const scene = new Scene([frame, inside, rectangle]);
  expect(scene.frames).toEqual([frame]);
  expect([...scene.withFrameId('frame')]).toEqual(['inside']);
  scene.apply([
    { ...inside, frameId: null },
    { ...rectangle, frameId: 'frame' },
  ]);
  expect([...scene.withFrameId('frame')]).toEqual(['rectangle']);
  scene.apply([], ['frame', 'rectangle']);
  expect(scene.frames).toEqual([]);
  expect([...scene.withFrameId('frame')]).toEqual([]);
});

test('what a frame paints includes its name, which can be hit', () => {
  const scene = new Scene([frame], (line) => line.length * 10);
  expect(elementBounds(frame).minY).toBeLessThanOrEqual(-24);
  expect(scene.query({ minX: 0, minY: -20, maxX: 10, maxY: -15 })).toEqual([frame]);
  expect(scene.hitTest({ x: 20, y: -12 })).toBe(frame);
  expect(scene.hitTest({ x: 100, y: -12 })).toBeNull();
  expect(scene.hitTest({ x: 100, y: 100 }, 0, undefined, true)).toBeNull();
});
