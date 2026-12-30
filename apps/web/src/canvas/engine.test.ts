import type { ArrowElement, CanvasElement, RectangleElement } from '@canvasly/shared';
import { describe, expect, onTestFinished, test } from 'vitest';
import * as Y from 'yjs';
import { stubCanvas } from '../test-canvas.ts';
import { arrow, rectangle, sticky, text } from '../test-elements.ts';
import { screenToWorld } from './camera.ts';
import { BoardDocument } from './document.ts';
import { arrowPieces } from './elements.ts';
import { CanvasEngine } from './engine.ts';

const square = (id: string, x: number): RectangleElement => ({
  ...rectangle,
  id,
  x,
  width: 100,
  height: 100,
});

/** At 100%, the middle square is in view from (350, 250) to (450, 350) and the others are not. */
const SQUARES = [square('left', 0), square('middle', 5_000), square('right', 10_000)];

function setup(elements: CanvasElement[] = SQUARES, readOnly = false) {
  const context = stubCanvas({ width: 800, height: 600 });
  const root = document.createElement('div');
  const overlay = document.createElement('canvas');
  root.append(overlay);
  const doc = new Y.Doc();
  const board = new BoardDocument(elements, doc);
  const layers = { root, scene: document.createElement('canvas'), overlay };
  const engine = new CanvasEngine(board, layers, { readOnly });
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
  /** Changes the board as someone else, who has the same elements. */
  const other = (change: (theirs: BoardDocument) => void) => {
    const theirDoc = new Y.Doc();
    Y.applyUpdate(theirDoc, Y.encodeStateAsUpdate(doc));
    change(new BoardDocument([], theirDoc));
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(theirDoc), 'other');
  };
  return { board, camera, click, context, drag, engine, last, other, overlay, selection, send };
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

describe('without a pointer', () => {
  const release = (key = 'ArrowRight') => window.dispatchEvent(new KeyboardEvent('keyup', { key }));

  test('a key that is held moves by many steps and is one undo step', () => {
    const { board, engine } = setup();
    engine.select(['middle']);
    for (let repeat = 0; repeat < 30; repeat++) expect(engine.nudge({ x: 5, y: 0 })).toBe(true);
    expect(board.canUndo).toBe(false);
    release();
    expect(board.elements.get('middle')).toMatchObject({ x: 5_150, y: 0 });
    engine.undo();
    expect(board.elements.get('middle')).toMatchObject({ x: 5_000, y: 0 });
    expect(board.canUndo).toBe(false);
  });

  test('a move ends when the window loses the keyboard, and before another action', () => {
    const { board, engine } = setup();
    engine.select(['middle']);
    engine.nudge({ x: 5, y: 0 });
    window.dispatchEvent(new Event('blur'));
    expect(board.elements.get('middle')).toMatchObject({ x: 5_005 });
    engine.nudge({ x: 5, y: 0 });
    engine.undo();
    expect(board.elements.get('middle')).toMatchObject({ x: 5_005 });
  });

  test('Escape while the key is held puts the element back', () => {
    const { board, engine } = setup();
    engine.select(['middle']);
    engine.nudge({ x: 5, y: 0 });
    engine.cancel();
    release();
    expect(board.elements.get('middle')).toMatchObject({ x: 5_000 });
    expect(engine.nudge({ x: 5, y: 0 })).toBe(true);
  });

  test('there is nothing to move without a selection or during a drag', () => {
    const { board, engine, send } = setup();
    expect(engine.nudge({ x: 5, y: 0 })).toBe(false);
    send('pointerdown', 400, 300);
    send('pointermove', 460, 320, { ctrlKey: true });
    expect(engine.nudge({ x: 5, y: 0 })).toBe(false);
    release();
    send('pointerup', 460, 320, { ctrlKey: true });
    expect(board.elements.get('middle')).toMatchObject({ x: 5_060, y: 20 });
  });

  test('the element with the focus comes into view, and one in view does not move the camera', () => {
    const { camera, engine } = setup();
    const before = camera();
    engine.goToElement('middle');
    expect(camera()).toBe(before);
    engine.goToElement('left');
    // Its left side is 80 pixels from the edge of the screen.
    expect(camera()).toEqual({ x: -80, y: -250, zoom: 1 });
    // Also while it moves.
    engine.select(['left']);
    engine.nudge({ x: -20, y: 0 });
    release();
    expect(camera().x).toBe(-100);
  });

  test('moving without the list leaves the camera alone, so it does not end following', () => {
    const { camera, engine } = setup();
    const before = camera();
    engine.select(['middle']);
    engine.nudge({ x: 3_000, y: 0 });
    release();
    expect(camera()).toBe(before);
  });

  test('adds what the tool draws in the middle, and the next one beside it', () => {
    const { board, engine, last, selection } = setup([]);
    engine.setTool('rectangle');
    engine.addInMiddle();
    expect(last()).toMatchObject({ type: 'rectangle', x: 330, y: 255 });
    expect(selection()).toEqual([last()?.id]);
    engine.setTool('ellipse');
    engine.addInMiddle();
    expect(last()).toMatchObject({ type: 'ellipse', x: 350, y: 275 });
    engine.setTool('sticky');
    engine.addInMiddle();
    engine.updateText('Hi');
    engine.finishEditing();
    expect(last()).toMatchObject({ type: 'sticky', text: 'Hi' });
    engine.setTool('freehand');
    engine.addInMiddle();
    expect(board.elements.size).toBe(3);
  });

  test('an arrow connects the two selected elements', () => {
    const { engine, last } = setup([...SQUARES, arrow]);
    engine.select(['right', 'left']);
    engine.setTool('arrow');
    engine.addInMiddle();
    expect(last()).toMatchObject({ type: 'arrow', startBinding: 'right', endBinding: 'left' });
    // Nothing can be attached to an arrow.
    engine.select(['left', 'arrow']);
    engine.setTool('arrow');
    engine.addInMiddle();
    expect(last()).toMatchObject({ type: 'arrow', startBinding: null, endBinding: null });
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

describe('someone else changes the board', () => {
  const middle = square('middle', 5_000);

  test('during a drag, it keeps their color and my position, and undo reverts only mine', async () => {
    const { board, context, engine, other, send } = setup();
    send('pointerdown', 400, 300);
    send('pointermove', 460, 320, { ctrlKey: true });
    await nextFrame();
    other((theirs) => theirs.change([{ ...middle, x: 7_000, fill: '#ff0000' }]));
    context.rect.mockClear();
    await nextFrame();
    expect(context.rect).toHaveBeenCalledWith(5_060, 20, 100, 100);
    send('pointerup', 460, 320, { ctrlKey: true });
    expect(board.elements.get('middle')).toEqual({ ...middle, x: 5_060, y: 20, fill: '#ff0000' });
    engine.undo();
    expect(board.elements.get('middle')).toEqual({ ...middle, x: 7_000, fill: '#ff0000' });
  });

  test('deleting what I drag ends the drag, and the element stays deleted', async () => {
    const { board, engine, other, selection, send } = setup();
    send('pointerdown', 400, 300);
    send('pointermove', 460, 320);
    await nextFrame();
    other((theirs) => theirs.change([], ['middle']));
    send('pointermove', 470, 330);
    await nextFrame();
    send('pointerup', 470, 330);
    expect(board.elements.has('middle')).toBe(false);
    expect(selection()).toEqual([]);
    expect(engine.store.getState().canUndo).toBe(false);
  });

  test('deleting one of several elements keeps the drag of the others', () => {
    const { board, engine, other, selection, send } = setup();
    engine.selectAll();
    send('pointerdown', 400, 300);
    send('pointermove', 460, 320, { ctrlKey: true });
    other((theirs) => theirs.change([], ['left']));
    send('pointerup', 460, 320, { ctrlKey: true });
    expect(board.elements.has('left')).toBe(false);
    expect(board.elements.get('right')).toMatchObject({ x: 10_060, y: 20 });
    expect(selection()).toEqual(['middle', 'right']);
  });

  test('deleting an element between pressing and releasing the button does not select it', () => {
    const { click, other, selection, send } = setup();
    click(400, 300);
    send('pointerdown', 400, 300);
    other((theirs) => theirs.change([], ['middle']));
    send('pointerup', 400, 300);
    expect(selection()).toEqual([]);
  });

  test('deleting the note I am typing in closes the editor and drops the text', () => {
    const { board, engine, other } = setup([sticky]);
    engine.selectAll();
    engine.editSelection();
    engine.updateText('Mine');
    other((theirs) => theirs.change([], ['sticky']));
    expect(engine.store.getState()).toMatchObject({ editing: null, elementCount: 0 });
    engine.finishEditing();
    expect(board.elements.size).toBe(0);
  });

  test('a note that moves while I type keeps the new place and my text', () => {
    const { board, engine, other } = setup([sticky]);
    engine.selectAll();
    engine.editSelection();
    engine.updateText('Mine');
    other((theirs) => theirs.change([{ ...sticky, x: 500, text: 'Theirs' }]));
    expect(engine.store.getState().editing).toMatchObject({ x: 500, text: 'Mine' });
    engine.finishEditing();
    expect(board.elements.get('sticky')).toMatchObject({ x: 500, text: 'Mine' });
  });

  test('opening the editor without typing does not revert their text', () => {
    const { board, engine, other } = setup([sticky]);
    engine.selectAll();
    engine.editSelection();
    other((theirs) => theirs.change([{ ...sticky, text: 'Theirs' }]));
    engine.finishEditing();
    expect(board.elements.get('sticky')).toMatchObject({ text: 'Theirs' });
    expect(board.canUndo).toBe(false);
  });
});

describe('read-only', () => {
  test('selects, pans and zooms', () => {
    const { camera, click, drag, engine, selection } = setup(SQUARES, true);
    click(400, 300);
    expect(selection()).toEqual(['middle']);
    engine.cancel();
    drag([300, 200], [500, 400]);
    expect(selection()).toEqual(['middle']);
    drag([400, 300], [440, 290], { button: 1 });
    engine.zoomBy(2);
    expect(camera().zoom).toBe(2);
    expect(engine.selectedElements).toHaveLength(1);
  });

  test('nothing changes the board, whoever asks for it', async () => {
    const { board, click, context, drag, engine, send } = setup([...SQUARES, sticky], true);
    const before = [...board.elements.values()];
    const all = () => [...board.elements.values()];
    engine.selectAll();
    engine.deleteSelection();
    expect(engine.nudge({ x: 5, y: 0 })).toBe(false);
    engine.finishNudge();
    engine.duplicateSelection();
    engine.paste([sticky]);
    engine.setTool('rectangle');
    expect(engine.store.getState().tool).toBe('select');
    engine.addInMiddle();
    drag([100, 100], [180, 160]);
    engine.zoomToFit();
    engine.selectAll();
    engine.cancel();
    engine.showView({ x: 5_050, y: 50, zoom: 1 });
    // The middle square, and then its corner.
    drag([400, 300], [460, 320]);
    drag([450, 350], [480, 370]);
    expect(all()).toEqual(before);

    click(400, 300);
    send('pointerdown', 400, 300);
    send('pointermove', 460, 320);
    context.rect.mockClear();
    await nextFrame();
    expect(context.rect).not.toHaveBeenCalledWith(5_060, 20, 100, 100);
    send('pointerup', 460, 320);

    engine.showView({ x: 50, y: 25, zoom: 1 });
    send('dblclick', 400, 300);
    engine.editSelection();
    engine.updateText('Changed');
    expect(engine.store.getState().editing).toBeNull();
    engine.undo();
    engine.redo();
    expect(all()).toEqual(before);
  });

  test('cannot undo what was done on the document before', () => {
    const { board, engine } = setup(SQUARES, true);
    board.change([], ['middle']);
    engine.undo();
    expect(board.elements.has('middle')).toBe(false);
  });
});

test('a view shown on another screen has the same middle', () => {
  const { camera, engine } = setup();
  engine.showView({ x: 100, y: 200, zoom: 2 });
  expect(camera()).toEqual({ x: -100, y: 50, zoom: 2 });
  expect(engine.view).toEqual({ x: 100, y: 200, zoom: 2 });
});

describe('looks', () => {
  test('another font measures the text again, in the same step', () => {
    const wide = { ...text, width: 500, height: 25 };
    const { board, engine } = setup([wide]);
    engine.changeSettings({ font: 'hand' });
    // The font cannot load here, but a promise is still in between.
    return Promise.resolve().then(() => {
      expect(board.settings.font).toBe('hand');
      expect(board.elements.get('text')).toMatchObject({ width: 50 });
      engine.undo();
      expect(board.settings.font).toBe('sans');
      expect(board.elements.get('text')).toMatchObject({ width: 500 });
    });
  });

  test('a shape without a fill is dragged from its inside only when it is selected', () => {
    const { board, drag, engine, selection } = setup(
      SQUARES.map((each) => ({ ...each, fill: 'none' })),
    );
    drag([400, 300], [420, 300], { ctrlKey: true });
    expect(selection()).toEqual([]);
    engine.select(['middle']);
    drag([400, 300], [420, 300], { ctrlKey: true });
    expect(board.elements.get('middle')).toMatchObject({ x: 5_020 });
  });

  test('a highlighter keeps its brush and its style for the next stroke', () => {
    const { drag, engine, last } = setup([]);
    engine.setTool('highlighter');
    engine.setStyle({ stroke: '#4ade80' });
    drag([100, 100], [200, 120]);
    expect(last()).toMatchObject({ type: 'freehand', brush: 'highlighter', stroke: '#4ade80' });
    expect(engine.store.getState().tool).toBe('highlighter');
  });
});

describe('the points of an arrow', () => {
  const line: ArrowElement = { ...arrow, start: { x: 0, y: 0 }, end: { x: 200, y: 0 } };
  // On the screen, from (300, 300) to (500, 300).
  const open = (element = line, others: CanvasElement[] = []) => {
    const parts = setup([element, ...others]);
    parts.engine.showView({ x: 100, y: 0, zoom: 1 });
    parts.engine.select(['arrow']);
    const points = () => (parts.board.elements.get('arrow') as ArrowElement).points;
    return { ...parts, points };
  };

  test('dragging the middle makes one under the pointer, also to the side', () => {
    const { board, drag, points } = open();
    drag([400, 300], [460, 240]);
    expect(points()).toEqual([{ x: 160, y: -60 }]);
    expect(board.elements.get('arrow')).toMatchObject({ start: line.start, end: line.end });
    board.undo();
    expect(points() ?? []).toEqual([]);
  });

  test('each piece has a handle for the next one', () => {
    const { drag, engine, points } = open();
    drag([400, 300], [400, 200]);
    const pieces = arrowPieces(engine.selectedElements[0] as ArrowElement);
    expect(pieces).toHaveLength(2);
    const { x = 0, y = 0 } = pieces[1]?.middle ?? {};
    drag([x + 300, y + 300], [480, 220]);
    expect(points()).toEqual([
      { x: 100, y: -100 },
      { x: 180, y: -80 },
    ]);
  });

  test('one can be moved, and goes to the grid when it is on', () => {
    const { drag, engine, points } = open({ ...line, points: [{ x: 100, y: -100 }] });
    drag([400, 200], [430, 180]);
    expect(points()).toEqual([{ x: 130, y: -120 }]);
    engine.toggleGrid();
    drag([430, 180], [451, 212]);
    expect(points()).toEqual([{ x: 160, y: -80 }]);
  });

  test('a click and Delete remove only the point, and then the arrow', () => {
    const { board, click, engine, points } = open({ ...line, points: [{ x: 100, y: -100 }] });
    click(400, 200);
    engine.deleteSelection();
    expect(points()).toEqual([]);
    engine.deleteSelection();
    expect(board.elements.size).toBe(0);
  });

  test('after dragging one, or after Escape, Delete is about the arrow', () => {
    const { board, click, drag, engine } = open();
    drag([400, 300], [400, 200]);
    engine.deleteSelection();
    expect(board.elements.size).toBe(0);
    board.undo();
    engine.select(['arrow']);
    click(400, 200);
    engine.cancel();
    expect(engine.store.getState().selection.size).toBe(1);
    engine.deleteSelection();
    expect(board.elements.size).toBe(0);
  });

  test('a double click removes one', () => {
    const { points, send } = open({ ...line, points: [{ x: 100, y: -100 }] });
    send('dblclick', 400, 200);
    expect(points()).toEqual([]);
  });

  test('a short arrow has a middle too', () => {
    const { drag, points } = open({ ...line, end: { x: 30, y: 0 } });
    drag([315, 300], [315, 260]);
    expect(points()).toEqual([{ x: 15, y: -40 }]);
  });

  test('an arrow with a bend from before gets one, and the panel makes it simple again', () => {
    const { board, drag, engine, points } = open({ ...line, bend: -0.25 });
    drag([400, 250], [420, 240]);
    expect(points()).toEqual([{ x: 120, y: -60 }]);
    expect(board.elements.get('arrow')).toMatchObject({ bend: 0 });
    engine.setStyle({ bend: 0.25 });
    expect(points()).toEqual([]);
    expect(board.elements.get('arrow')).toMatchObject({ bend: 0.25 });
  });

  test('they stay when one attached element moves, and go along when both do', () => {
    const ends = [
      { ...rectangle, id: 'from', x: -100, y: -25 },
      { ...rectangle, id: 'to', x: 200, y: -25 },
    ];
    const attached = {
      ...line,
      startBinding: 'from',
      endBinding: 'to',
      points: [{ x: 100, y: -80 }],
    };
    const { board, engine, points } = open(attached, ends);
    const nudge = (ids: string[]) => {
      engine.select(ids);
      engine.nudge({ x: 0, y: 10 });
      engine.finishNudge();
    };
    nudge(['to']);
    expect(points()).toEqual([{ x: 100, y: -80 }]);
    nudge(['from', 'to']);
    expect(points()).toEqual([{ x: 100, y: -70 }]);
    expect(board.elements.get('arrow')).toMatchObject({ startBinding: 'from', endBinding: 'to' });
    board.undo();
    expect(points()).toEqual([{ x: 100, y: -80 }]);
  });
});
