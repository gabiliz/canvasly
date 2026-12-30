import { expect, onTestFinished, test } from 'vitest';
import { stubCanvas } from '../test-canvas.ts';
import { frame, rectangle } from '../test-elements.ts';
import { BoardDocument } from './document.ts';
import { CanvasEngine } from './engine.ts';
import { snapEdgesToGrid, snapToElements } from './snapping.ts';

const target = { minX: 0, minY: 0, maxX: 100, maxY: 100 };

test('aligns the nearest edge and draws a guide across both elements', () => {
  const moving = { minX: 97, minY: 300, maxX: 157, maxY: 340 };
  const snap = snapToElements({ x: [97, 127, 157], y: [300, 320, 340] }, moving, [target], 6);
  expect(snap).toEqual({ dx: 3, dy: 0, guides: [{ axis: 'x', at: 100, from: 0, to: 340 }] });
});

test('does nothing when everything is too far', () => {
  const moving = { minX: 110, minY: 300, maxX: 130, maxY: 340 };
  const snap = snapToElements({ x: [110, 130], y: [300] }, moving, [target], 6);
  expect(snap).toEqual({ dx: 0, dy: 0, guides: [] });
});

test('the grid moves the first edge to the nearest line', () => {
  expect(snapEdgesToGrid({ x: [31, 90], y: [] })).toEqual({ dx: 9, dy: 0, guides: [] });
});

test('a frame aligns by its box and not by its name, and never with its own content', () => {
  stubCanvas({ width: 800, height: 600 });
  const board = new BoardDocument([
    { ...frame, width: 200, height: 200 },
    // As near to the left border as something to align with would have to be.
    { ...rectangle, x: 13, y: 60, width: 20, height: 20, z: 1, frameId: 'frame' },
    { ...rectangle, id: 'target', x: 300, y: 100, width: 40, height: 40, z: 1 },
  ]);
  const overlay = document.createElement('canvas');
  const layers = {
    root: document.createElement('div'),
    scene: document.createElement('canvas'),
    overlay,
  };
  const engine = new CanvasEngine(board, layers, {});
  onTestFinished(() => engine.destroy());
  const send = (type: string, x: number, y: number) => {
    const { camera } = engine.store.getState();
    const at = { clientX: x - camera.x, clientY: y - camera.y };
    overlay.dispatchEvent(new PointerEvent(type, at));
  };
  send('pointerdown', 200, 150);
  // The top is 3 above the top of the target, and the left is 1 away from the content.
  send('pointermove', 212, 247);
  send('pointerup', 212, 247);
  expect(board.elements.get('frame')).toMatchObject({ x: 12, y: 100 });
  expect(board.elements.get('rectangle')).toMatchObject({ x: 25, y: 160 });
});
