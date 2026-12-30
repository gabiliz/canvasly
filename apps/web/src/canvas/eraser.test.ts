import type { CanvasElement } from '@canvasly/shared';
import { describe, expect, test, vi } from 'vitest';
import { frame, rectangle } from '../test-elements.ts';
import { touchedBy } from './eraser.ts';
import { Scene } from './scene.ts';

const box = (id: string, x: number, more: Partial<CanvasElement> = {}): CanvasElement =>
  ({ ...rectangle, id, x, y: 0, width: 50, height: 50, ...more }) as CanvasElement;
const at = (x: number, y = 25) => ({ x, y });
const touched = (scene: Scene, from = at(0), to = from, tolerance = 6) =>
  [...touchedBy(scene, from, to, tolerance)].sort();

describe('what the eraser touches', () => {
  test('counts the whole way between two points, and not only its ends', () => {
    const scene = new Scene([box('a', 100), box('b', 5_000)]);
    expect(touched(scene, at(0), at(10_000))).toEqual(['a', 'b']);
  });

  test('a thin line that is crossed at once', () => {
    const line: CanvasElement = {
      id: 'line',
      type: 'arrow',
      z: 0,
      start: { x: 500, y: -500 },
      end: { x: 501, y: 500 },
      startBinding: null,
      endBinding: null,
      stroke: '#000000',
      strokeWidth: 1,
    };
    expect(touched(new Scene([line]), at(0), at(1_000))).toEqual(['line']);
  });

  test('has a target that grows with the tolerance', () => {
    const scene = new Scene([box('a', 100)]);
    expect(touched(scene, at(90))).toEqual([]);
    expect(touched(scene, at(90), at(90), 12)).toEqual(['a']);
  });

  test('what is under another element only where nothing covers it', () => {
    const scene = new Scene([box('under', 0, { width: 200 }), box('over', 100, { z: 1 })]);
    expect(touched(scene, at(125))).toEqual(['over']);
    expect(touched(scene, at(125), at(60))).toEqual(['over', 'under']);
  });

  test('the inside of a shape without a fill is not the shape', () => {
    const scene = new Scene([box('frame', 0, { fill: 'none', width: 200, height: 200 })]);
    expect(touched(scene, at(100, 100), at(150, 100))).toEqual([]);
    expect(touched(scene, at(100, 100), at(250, 100))).toEqual(['frame']);
  });

  test('the text of a shape without a fill is part of it', () => {
    const frame = box('frame', 0, { fill: 'none', width: 200, height: 200, text: 'Hello' });
    const scene = new Scene([frame], (line) => line.length * 10);
    expect(touched(scene, at(60, 100))).toEqual([]);
    expect(touched(scene, at(60, 100), at(90, 100))).toEqual(['frame']);
  });

  test('the border and the name of a frame, and not its inside', () => {
    const inside = box('inside', 300);
    const scene = new Scene([frame, { ...inside, z: 1 }], (line) => line.length * 10);
    expect(touched(scene, at(100, 100), at(200, 200))).toEqual([]);
    expect(touched(scene, at(100, 25), at(320, 25))).toEqual(['inside']);
    expect(touched(scene, at(20, -12))).toEqual(['frame']);
    expect(touched(scene, at(200, -12))).toEqual([]);
    expect(touched(scene, at(100, 200), at(100, 400))).toEqual(['frame']);
  });

  test('asks the index about one place at a time, and not about the whole board', () => {
    const elements = Array.from({ length: 5_000 }, (_, i) => box(`${i}`, i * 100));
    const scene = new Scene(elements);
    const hitTest = vi.spyOn(scene, 'hitTest');
    const query = vi.spyOn(scene, 'query');
    expect(touched(scene, at(20), at(30))).toEqual(['0']);
    expect(hitTest).toHaveBeenCalledTimes(3);
    expect(query).not.toHaveBeenCalled();
  });
});
