import type { CanvasElement } from '@canvasly/shared';
import { describe, expect, onTestFinished, test } from 'vitest';
import { stubCanvas } from '../test-canvas.ts';
import { rectangle, sticky } from '../test-elements.ts';
import { screenToWorld } from './camera.ts';
import { BoardDocument } from './document.ts';
import { CanvasEngine } from './engine.ts';

const square = (id: string, x: number): CanvasElement => ({
  ...rectangle,
  id,
  x,
  width: 100,
  height: 100,
});

/** At 100%, the middle square is in view from (350, 250) to (450, 350) and the others are not. */
const SQUARES = [square('left', 0), square('middle', 5_000), square('right', 10_000)];

function setup(elements: CanvasElement[] = SQUARES) {
  const context = stubCanvas({ width: 800, height: 600 });
  const root = document.createElement('div');
  const overlay = document.createElement('canvas');
  root.append(overlay);
  const board = new BoardDocument(elements);
  const engine = new CanvasEngine(board, {
    root,
    scene: document.createElement('canvas'),
    overlay,
  });
  onTestFinished(() => engine.destroy());

  const send = (type: string, x: number, y: number, init: PointerEventInit = {}) =>
    overlay.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, ...init }));
  const drag = (from: [number, number], to: [number, number], init: PointerEventInit = {}) => {
    send('pointerdown', ...from, init);
    send('pointermove', ...to, init);
    send('pointerup', ...to, init);
  };
  const click = (x: number, y: number, init: PointerEventInit = {}) => drag([x, y], [x, y], init);
  const camera = () => engine.store.getState().camera;
  const selection = () => [...engine.store.getState().selection];
  const last = () => [...board.elements.values()].at(-1);
  return { board, camera, click, context, drag, engine, last, overlay, selection, send };
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

describe('view', () => {
  test('starts centered at 100% and draws only what is in view', async () => {
    const { camera, context, engine } = setup();
    await nextFrame();
    expect(camera()).toEqual({ x: 4_650, y: -250, zoom: 1 });
    expect(context.fill).toHaveBeenCalledTimes(1);

    context.fill.mockClear();
    engine.zoomToFit();
    await nextFrame();
    expect(context.fill).toHaveBeenCalledTimes(3);
  });

  test('the wheel pans, and does not scroll the page', () => {
    const { camera, overlay } = setup();
    const event = new WheelEvent('wheel', {
      deltaX: 30,
      deltaY: 50,
      bubbles: true,
      cancelable: true,
    });
    overlay.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(camera()).toEqual({ x: 4_680, y: -200, zoom: 1 });
  });

  test.each(['ctrlKey', 'metaKey'])('the wheel with %s zooms around the cursor', (modifier) => {
    const { camera, overlay } = setup();
    const cursor = { x: 200, y: 100 };
    const before = screenToWorld(camera(), cursor);
    const init = { deltaY: -10, clientX: 200, clientY: 100, bubbles: true, [modifier]: true };
    overlay.dispatchEvent(new WheelEvent('wheel', init));
    expect(camera().zoom).toBeCloseTo(Math.exp(0.1));
    const after = screenToWorld(camera(), cursor);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  test('dragging with space held pans, even from an element', () => {
    const { board, camera, drag } = setup();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    drag([400, 300], [440, 290]);
    expect(camera()).toEqual({ x: 4_610, y: -240, zoom: 1 });
    expect(board.canUndo).toBe(false);
  });

  test('hovering draws the outline without redrawing the scene', async () => {
    const { context, send } = setup();
    await nextFrame();
    context.fill.mockClear();
    context.stroke.mockClear();
    send('pointermove', 400, 300);
    await nextFrame();
    expect(context.fill).not.toHaveBeenCalled();
    expect(context.stroke).toHaveBeenCalledTimes(1);
  });
});

describe('selecting and moving', () => {
  test('one drag selects and moves, and is one undo step', () => {
    const { board, drag, engine, selection } = setup();
    drag([400, 300], [460, 320], { ctrlKey: true });
    expect(selection()).toEqual(['middle']);
    expect(board.elements.get('middle')).toMatchObject({ x: 5_060, y: 20 });
    expect(engine.store.getState()).toMatchObject({ canUndo: true, canRedo: false });
    engine.undo();
    expect(engine.store.getState()).toMatchObject({ canUndo: false, canRedo: true });
    expect(board.elements.get('middle')).toMatchObject({ x: 5_000, y: 0 });
  });

  test('Escape during a drag puts everything back', async () => {
    const { board, context, engine, send } = setup();
    send('pointerdown', 400, 300);
    send('pointermove', 460, 320);
    await nextFrame();
    context.rect.mockClear();
    engine.cancel();
    send('pointerup', 460, 320);
    await nextFrame();
    expect(context.rect).toHaveBeenCalledWith(5_000, 0, 100, 100);
    expect(board.canUndo).toBe(false);
  });

  test('the marquee selects what is completely inside', () => {
    const { drag, selection } = setup();
    drag([300, 200], [440, 340]);
    expect(selection()).toEqual([]);
    drag([300, 200], [500, 400]);
    expect(selection()).toEqual(['middle']);
  });

  test('dragging a handle resizes', () => {
    const { board, click, drag } = setup();
    click(400, 300);
    drag([450, 350], [480, 370]);
    expect(board.elements.get('middle')).toMatchObject({ x: 5_000, width: 130, height: 120 });
  });
});

describe('drawing', () => {
  test('a drag draws a box, selects it and goes back to the select tool', () => {
    const { drag, engine, last, selection } = setup();
    engine.setTool('ellipse');
    drag([100, 100], [180, 160]);
    expect(last()).toMatchObject({ type: 'ellipse', x: 4_750, y: -150, width: 80, height: 60 });
    expect(selection()).toEqual([last()?.id]);
    expect(engine.store.getState().tool).toBe('select');
  });

  test('with the grid on, new boxes land on it', () => {
    const { drag, engine, last } = setup();
    engine.toggleGrid();
    engine.setTool('rectangle');
    drag([103, 98], [188, 157]);
    expect(last()).toMatchObject({ x: 4_760, y: -160, width: 80, height: 60 });
  });

  test('an arrow drawn onto an element attaches and survives its deletion', () => {
    const { board, click, drag, engine } = setup();
    const line = () => [...board.elements.values()].find(({ type }) => type === 'arrow');
    engine.setTool('arrow');
    drag([200, 300], [400, 300]);
    expect(line()).toMatchObject({ type: 'arrow', startBinding: null, endBinding: 'middle' });

    click(400, 300);
    engine.deleteSelection();
    expect(board.elements.has('middle')).toBe(false);
    // It stays at the edge of where the square was.
    expect(line()).toMatchObject({ endBinding: null, end: { x: 4_996, y: 50 } });
    engine.undo();
    expect(line()).toMatchObject({ endBinding: 'middle' });
  });

  test('a new note and its text are one undo step', () => {
    const { board, click, engine, last } = setup();
    engine.setTool('sticky');
    click(100, 100);
    expect(engine.store.getState().editing).toMatchObject({ type: 'sticky', text: '' });
    expect(board.elements.size).toBe(3);
    engine.updateText('Hi');
    engine.finishEditing();
    expect(last()).toMatchObject({ type: 'sticky', text: 'Hi' });
    engine.undo();
    expect(board.elements.size).toBe(3);
  });

  test('a text left empty is not created, and one emptied later is deleted', () => {
    const { board, click, engine } = setup();
    engine.setTool('text');
    click(100, 100);
    engine.finishEditing();
    expect(board.canUndo).toBe(false);

    engine.setTool('text');
    click(100, 100);
    engine.updateText('Hi');
    engine.finishEditing();
    expect(board.elements.size).toBe(4);
    engine.editSelection();
    engine.updateText('');
    engine.finishEditing();
    expect(board.elements.size).toBe(3);
  });
});

test('duplicating and pasting add copies and select them', () => {
  const { board, engine, selection, send } = setup([sticky]);
  engine.selectAll();
  engine.duplicateSelection();
  expect(board.elements.size).toBe(2);
  expect(board.elements.get(selection()[0] ?? '')).toMatchObject({ x: 20, y: 20, z: 1 });

  send('pointermove', 400, 300);
  engine.paste([sticky]);
  // The first note was centered on the screen, so this copy lands exactly on it.
  expect(board.elements.get(selection()[0] ?? '')).toMatchObject({ x: 0, y: 0, z: 2 });
});
