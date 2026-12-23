import { describe, expect, test } from 'vitest';
import { createDemoScene } from './demo-scene.ts';
import { type ArrowElement, type CanvasElement, elementBounds, hitsElement } from './elements.ts';
import type { Bounds } from './geometry.ts';
import { Scene } from './scene.ts';

const colors = { fill: '#fff', stroke: '#000' };
const box = { x: 0, y: 0, width: 100, height: 50, ...colors };
const rectangle: CanvasElement = { id: 'rectangle', type: 'rectangle', ...box };
const ellipse: CanvasElement = { id: 'ellipse', type: 'ellipse', ...box };
const arrow: ArrowElement = {
  id: 'arrow',
  type: 'arrow',
  start: { x: 0, y: 0 },
  end: { x: 100, y: 100 },
  stroke: '#000',
};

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
    const stacked = new Scene([rectangle, ellipse]);
    expect(stacked.hitTest({ x: 50, y: 25 })?.id).toBe('ellipse');
    expect(stacked.hitTest({ x: 2, y: 2 })?.id).toBe('rectangle');
    expect(stacked.hitTest({ x: 500, y: 500 })).toBeNull();
  });

  test('an empty scene has no bounds and no hits', () => {
    const empty = new Scene([]);
    expect(empty.bounds).toBeNull();
    expect(empty.hitTest({ x: 0, y: 0 })).toBeNull();
  });
});
