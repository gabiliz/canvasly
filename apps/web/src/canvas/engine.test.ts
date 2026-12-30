import {
  type ArrowElement,
  type BoardSettings,
  type CanvasElement,
  elementSchema,
  type RectangleElement,
} from '@canvasly/shared';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import * as Y from 'yjs';
import { stubCanvas } from '../test-canvas.ts';
import { arrow, elbow, rectangle, sticky, text } from '../test-elements.ts';
import { resolveArrow } from './bindings.ts';
import { MAX_ZOOM, MIN_ZOOM, screenToWorld } from './camera.ts';
import { parseElements, serializeElements } from './clipboard.ts';
import { BoardDocument } from './document.ts';
import { arrowPieces, arrowPoints } from './elements.ts';
import { CanvasEngine } from './engine.ts';
import { selectionHandles } from './handles.ts';
import { LOOKS } from './looks.ts';
import { DEFAULT_STYLES } from './styles.ts';

const at = (x: number, y: number) => ({ x, y });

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
  return {
    board,
    camera,
    click,
    context,
    doc,
    drag,
    engine,
    last,
    other,
    overlay,
    selection,
    send,
  };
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

  test('a marquee changes the selection only when it reaches something else', async () => {
    const { engine, selection, send } = setup();
    let changes = 0;
    engine.store.subscribe((state, before) => {
      if (state.selection !== before.selection) changes++;
    });
    send('pointerdown', 300, 200);
    for (const x of [470, 480, 490]) {
      send('pointermove', x, 400);
      await nextFrame();
    }
    expect(selection()).toEqual(['middle']);
    expect(changes).toBe(1);
    send('pointermove', 400, 400);
    await nextFrame();
    expect(selection()).toEqual([]);
    send('pointerup', 400, 400);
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

describe('opening a saved board', () => {
  const { mat, notebook, studio } = LOOKS;
  const plain = new BoardDocument().settings;
  const withLookOf = (settings: Partial<BoardSettings>) =>
    new BoardDocument([], undefined, settings).settings;
  const saved: CanvasElement[] = [
    { ...square('a', 1_000), z: 5, groupId: 'group', locked: true },
    { ...square('b', 1_400), z: 7, groupId: 'group' },
    // The ends are old: the elements moved after the arrow was attached.
    { ...arrow, z: 9, startBinding: 'a', endBinding: 'b', end: { x: -9_000, y: 0 } },
  ];

  test('a board without elements comes back as it was, in one step', () => {
    const { board, camera, engine, selection } = setup([]);
    engine.importBoard(saved, withLookOf(mat.settings));

    const [a, b, line] = [...board.elements.values()];
    expect([a, b, line]).toEqual([
      { ...saved[0], id: a?.id, groupId: a?.groupId, z: 1 },
      { ...saved[1], id: b?.id, groupId: a?.groupId, z: 2 },
      { ...saved[2], id: line?.id, startBinding: a?.id, endBinding: b?.id, z: 3 },
    ]);
    expect(saved.map(({ id }) => id)).not.toContain(a?.id);
    expect(board.settings).toEqual(withLookOf(mat.settings));
    expect(selection()).toEqual([]);
    // All of it is in view.
    expect(screenToWorld(camera(), { x: 400, y: 300 }).x).toBeCloseTo(1_250);

    engine.undo();
    expect(board.elements.size).toBe(0);
    expect(board.settings).toEqual(plain);
    expect(board.canUndo).toBe(false);
    engine.redo();
    expect(board.elements.size).toBe(3);
    expect(board.settings).toEqual(withLookOf(mat.settings));
  });

  test('what the saved board never chose is missing again, also for someone else', () => {
    const { board, engine, other } = setup([]);
    board.startWith(studio.settings);
    engine.importBoard(saved, plain);
    expect(board.settings).toEqual(plain);
    other((theirs) => expect(theirs.settings).toEqual(plain));
    engine.undo();
    expect(board.settings).toEqual(withLookOf(studio.settings));
  });

  test('a look that still waits for its font does not come after it', async () => {
    const { board, engine } = setup([]);
    engine.changeSettings(notebook.settings);
    engine.importBoard(saved, withLookOf(mat.settings));
    await new Promise((resolve) => setTimeout(resolve));
    expect(board.settings).toEqual(withLookOf(mat.settings));
  });

  test('a board with something keeps its look, and the rest arrives in the middle', () => {
    const { board, engine, camera, selection, send } = setup();
    const before = { camera: camera(), settings: board.settings };
    // Not where the pointer is, which was on a menu.
    send('pointermove', 10, 10);
    engine.importBoard(saved, withLookOf(mat.settings));

    const [a, b, line] = [...board.elements.values()].slice(3);
    // 500 wide around (5050, 50), which is the middle of the screen.
    expect(a).toMatchObject({ x: 4_800, y: 0, locked: false });
    expect(b).toMatchObject({ x: 5_200, y: 0, groupId: a?.groupId });
    expect(line).toMatchObject({ startBinding: a?.id, endBinding: b?.id });
    expect(selection()).toEqual([a?.id, b?.id, line?.id]);
    expect({ camera: camera(), settings: board.settings }).toEqual(before);

    engine.undo();
    expect([...board.elements.keys()]).toEqual(['left', 'middle', 'right']);
    expect(board.canUndo).toBe(false);
  });

  test('a text from a board with another font gets the size that it has here', () => {
    const wide = { ...text, width: 500, height: 25 };
    const { engine, last } = setup();
    engine.importBoard([wide], plain);
    expect(last()).toMatchObject({ width: 500 });
    engine.importBoard([wide], withLookOf({ font: 'hand' }));
    expect(last()).toMatchObject({ width: 50 });
  });

  test('the same board twice gives two copies', () => {
    const { board, engine } = setup([]);
    engine.importBoard(saved, plain);
    engine.importBoard(saved, plain);
    expect(board.elements.size).toBe(6);
  });

  test('nothing to open changes nothing, and a viewer cannot open anything', () => {
    const { board, engine } = setup([]);
    engine.importBoard([], withLookOf(mat.settings));
    expect(board.settings).toEqual(plain);
    expect(board.canUndo).toBe(false);

    const viewer = setup([], true);
    viewer.engine.importBoard(saved, withLookOf(mat.settings));
    expect(viewer.board.elements.size).toBe(0);
    expect(viewer.board.settings).toEqual(plain);
  });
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

  describe('of the board', () => {
    const { studio, mat, chalk, notebook } = LOOKS;
    const { fill, stroke } = DEFAULT_STYLES.rectangle;
    const given = (colors: { fill: string; stroke: string }) => ({
      ...colors,
      lookFill: colors.fill,
      lookStroke: colors.stroke,
    });
    const inMat = given({ fill: mat.fills.rectangle, stroke: mat.ink });
    const inStudio = given({ fill: studio.fills.rectangle, stroke: studio.ink });
    const old = SQUARES.map((each) => ({ ...each, fill, stroke }));
    const styles = (engine: CanvasEngine) => engine.store.getState().styles;
    /** The font of some looks cannot load here, but a promise is still in between. */
    const fontLoaded = () => new Promise((resolve) => setTimeout(resolve));

    test('a look, its colors and the size of the texts are one step', async () => {
      const wide = { ...text, width: 500, height: 25 };
      const { board, engine } = setup([...old, wide]);
      const before = new Map(board.elements);
      engine.changeSettings(chalk.settings);
      await fontLoaded();
      const colored = { fill: 'none', stroke: chalk.ink, lookFill: 'none', lookStroke: chalk.ink };
      const check = () => {
        expect(board.settings).toEqual(chalk.settings);
        expect(board.elements.get('left')).toEqual({ ...old[0], ...colored });
        expect(board.elements.get('text')).toEqual({ ...wide, width: 50 });
        expect(styles(engine).rectangle).toMatchObject({ ...colored, strokeWidth: 2.6 });
      };
      check();
      engine.undo();
      expect(board.canUndo).toBe(false);
      expect(board.elements).toEqual(before);
      expect(board.settings).not.toHaveProperty('look');
      expect(styles(engine)).toStrictEqual(DEFAULT_STYLES);
      engine.redo();
      expect(board.canRedo).toBe(false);
      check();
    });

    test('while the font loads, new elements count and what is chosen again wins', async () => {
      const { board, engine } = setup(old);
      engine.changeSettings(notebook.settings);
      board.change([{ ...square('new', 500), fill, stroke }], ['left']);
      engine.changeSettings({ grid: false });
      await fontLoaded();
      expect(board.settings).toEqual({ ...notebook.settings, grid: false });
      expect(board.elements.get('new')).toMatchObject({ stroke: notebook.ink });
      expect(board.elements.has('left')).toBe(false);

      engine.changeSettings(chalk.settings);
      engine.changeSettings(LOOKS.blueprint.settings);
      engine.changeSettings(mat.settings);
      await fontLoaded();
      expect(board.settings).toEqual(mat.settings);
      expect(board.elements.get('new')).toMatchObject(inMat);
    });

    test('changing only the lines, the corners or the grid keeps the look and the colors', () => {
      const { board, engine } = setup(old);
      engine.changeSettings(mat.settings);
      const { elements } = board;
      const before = new Map(elements);
      engine.changeSettings({ lines: 'sketch', corners: 'round', gridStyle: 'dots' });
      expect(board.settings.look).toBe('mat');
      expect(elements).toEqual(before);
    });

    test('changes locked elements, and no thickness', () => {
      const { board, engine } = setup([{ ...square('box', 0), fill, stroke, locked: true }]);
      engine.changeSettings(LOOKS.stickers.settings);
      return fontLoaded().then(() => {
        expect(board.elements.get('box')).toMatchObject({ stroke: LOOKS.stickers.ink });
        expect(board.elements.get('box')).not.toHaveProperty('strokeWidth');
      });
    });

    test('a viewer cannot', () => {
      const { board, engine } = setup(old, true);
      engine.changeSettings(mat.settings);
      expect([...board.elements.values()]).toEqual(old);
    });

    test('new elements have the colors, the marks and the width of the look', () => {
      const { drag, engine, last } = setup([]);
      engine.changeSettings(mat.settings);
      const draw = (tool: 'rectangle' | 'diamond' | 'arrow' | 'line' | 'freehand') => {
        engine.setTool(tool);
        drag([100, 100], [200, 200]);
        return last();
      };
      expect(draw('rectangle')).toMatchObject({ ...inMat, strokeWidth: 2.2 });
      expect(draw('diamond')).toMatchObject({ lookFill: mat.fills.diamond, strokeWidth: 2.2 });
      const lined = { stroke: mat.ink, lookStroke: mat.ink };
      expect(draw('arrow')).toMatchObject({ ...lined, strokeWidth: 2.2 });
      expect(draw('line')).toMatchObject({ ...lined, strokeWidth: 2.2 });
      expect(draw('freehand')).toMatchObject({ ...lined, strokeWidth: 5 });
      engine.setTool('highlighter');
      drag([100, 100], [200, 200]);
      expect(last()).toMatchObject({ stroke: '#facc15', strokeWidth: 20 });
      expect(last()).not.toHaveProperty('lookStroke');
      engine.setTool('sticky');
      drag([100, 100], [100, 100]);
      engine.finishEditing();
      expect(last()).toMatchObject({ fill: mat.fills.sticky, lookFill: mat.fills.sticky });
      expect(last()).not.toHaveProperty('lookStroke');
    });

    test('without a look, new elements are as before, and a chosen color says so', () => {
      const { drag, engine, last } = setup([]);
      engine.setTool('rectangle');
      drag([100, 100], [200, 200]);
      const { id, z, x, y } = last() as RectangleElement;
      expect(last()).toStrictEqual({
        ...{ id, z, x, y, type: 'rectangle', width: 100, height: 100, rotation: 0 },
        ...DEFAULT_STYLES.rectangle,
      });
      // The same color as the default.
      engine.setStyle({ fill });
      expect(last()).toMatchObject({ fill, lookFill: null });
      expect(last()).not.toHaveProperty('lookStroke');
      engine.setTool('rectangle');
      drag([300, 300], [400, 400]);
      expect(last()).toMatchObject({ fill, lookFill: null });
      engine.changeSettings(mat.settings);
      expect(last()).toMatchObject({ fill, lookFill: null, stroke: mat.ink, lookStroke: mat.ink });
    });

    test('the thickness is of the look, and a tool keeps its level', () => {
      const { board, engine } = setup(old);
      engine.setTool('arrow');
      engine.setThickness(2);
      expect(styles(engine).arrow.strokeWidth).toBe(8);
      engine.changeSettings(mat.settings);
      expect(styles(engine).arrow.strokeWidth).toBe(8.8);
      engine.select(['left']);
      engine.setTool('select');
      engine.select(['left']);
      engine.setThickness(1);
      expect(board.elements.get('left')).toMatchObject({ strokeWidth: 4.4 });
    });

    test('tools follow the look of someone else and the one of a board that opens', () => {
      const { board, engine, other } = setup(old);
      engine.setTool('ellipse');
      engine.setStyle({ stroke: '#ff0000' });
      other((theirs) => theirs.changeSettings(mat.settings));
      expect(styles(engine).rectangle).toMatchObject(inMat);
      expect(styles(engine).ellipse).toMatchObject({
        fill: mat.fills.ellipse,
        stroke: '#ff0000',
        lookStroke: null,
      });
      // Only the tools. The elements are for the one who chose the look.
      expect([...board.elements.values()]).toEqual(old);
      expect(board.canUndo).toBe(false);

      const layers = {
        root: document.createElement('div'),
        scene: document.createElement('canvas'),
        overlay: document.createElement('canvas'),
      };
      const opened = new CanvasEngine(board, layers);
      onTestFinished(() => opened.destroy());
      expect(styles(opened).rectangle).toMatchObject({ ...inMat, strokeWidth: 2.2 });
    });

    test('a look that arrives during a drag keeps its colors when the drag ends', async () => {
      const { board, context, engine, other, send } = setup(old);
      const look = (theirs: BoardDocument) =>
        theirs.changeSettings(
          mat.settings,
          old.map((each) => ({ ...each, ...inMat })),
        );
      send('pointerdown', 400, 300);
      send('pointermove', 460, 320, { ctrlKey: true });
      await nextFrame();
      other(look);
      context.rect.mockClear();
      await nextFrame();
      expect(context.rect).toHaveBeenCalledWith(5_060, 20, 100, 100);
      send('pointerup', 460, 320, { ctrlKey: true });
      expect(board.elements.get('middle')).toEqual({ ...old[1], ...inMat, x: 5_060, y: 20 });
      engine.undo();
      expect(board.elements.get('middle')).toEqual({ ...old[1], ...inMat });
    });

    test('a look of my own that waited for its font does not end a drag either', async () => {
      const { board, engine, send } = setup(old);
      engine.changeSettings(chalk.settings);
      send('pointerdown', 400, 300);
      send('pointermove', 460, 320, { ctrlKey: true });
      await fontLoaded();
      expect(board.settings.look).toBe('chalk');
      send('pointerup', 460, 320, { ctrlKey: true });
      expect(board.elements.get('middle')).toMatchObject({ x: 5_060, y: 20, stroke: chalk.ink });
    });

    test('a look that arrives while I type in a note keeps its color and my text', () => {
      const note = { ...sticky, fill: DEFAULT_STYLES.sticky.fill };
      const { board, engine, other } = setup([note]);
      const colors = { fill: mat.fills.sticky, lookFill: mat.fills.sticky };
      engine.selectAll();
      engine.editSelection();
      engine.updateText('Mine');
      other((theirs) => theirs.changeSettings(mat.settings, [{ ...note, ...colors }]));
      expect(engine.store.getState().editing).toMatchObject(colors);
      engine.finishEditing();
      expect(board.elements.get('sticky')).toMatchObject({ ...colors, text: 'Mine' });
    });

    test('copies keep the colors and the marks, and the next look changes the defaults', () => {
      const { board, engine } = setup([]);
      engine.changeSettings(studio.settings);
      const chosen = { ...square('b', 200), ...inMat, fill: '#ff0000', lookFill: null };
      engine.paste([{ ...square('a', 0), ...inMat }, chosen]);
      const [a, b] = board.elements.values();
      expect(a).toMatchObject(inMat);
      expect(b).toMatchObject({ fill: '#ff0000', lookFill: null, lookStroke: mat.ink });
      engine.duplicateSelection();
      expect([...board.elements.values()].slice(2)).toMatchObject([
        { ...inMat },
        { fill: '#ff0000', lookFill: null },
      ]);
      engine.changeSettings(studio.settings);
      const [first, second] = board.elements.values();
      expect(first).toMatchObject(inStudio);
      expect(second).toMatchObject({ fill: '#ff0000', lookFill: null, stroke: studio.ink });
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

/** On the screen, `a` is from (200, 250) to (300, 350), and the others 150 to the right of it. */
const near = (id: string, x: number, more: Partial<RectangleElement> = {}): RectangleElement => ({
  ...square(id, x),
  ...more,
});
const inView = (elements: CanvasElement[], readOnly = false) => {
  const parts = setup(elements, readOnly);
  parts.engine.showView({ x: 200, y: 50, zoom: 1 });
  const get = (id: string) => parts.board.elements.get(id) as RectangleElement;
  const selected = () => parts.selection().sort();
  return { ...parts, get, selected };
};

describe('the arrows of a group', () => {
  const one = { groupId: 'one' };
  const box = near('a', 0, one);
  const attached: ArrowElement = {
    ...arrow,
    ...one,
    z: 1,
    startBinding: 'a',
    endBinding: 'b',
  };
  const ends = { startBinding: 'a', endBinding: 'b' };

  test('stay attached to a locked one when the others move', () => {
    const { board, drag, engine } = inView([
      box,
      near('b', 300, { ...one, locked: true }),
      attached,
    ]);
    drag([250, 300], [250, 400], { ctrlKey: true });
    expect(board.elements.get('a')).toMatchObject({ y: box.y + 100 });
    expect(board.elements.get('b')).toMatchObject({ x: 300, y: box.y });
    expect(board.elements.get('arrow')).toMatchObject(ends);
    engine.nudge({ x: 0, y: 20 });
    engine.finishNudge();
    expect(board.elements.get('a')).toMatchObject({ y: box.y + 120 });
    expect(board.elements.get('arrow')).toMatchObject(ends);
  });

  test('stay attached when someone locks one during the drag', () => {
    const b = near('b', 300, one);
    const { board, other, send } = inView([box, b, attached]);
    send('pointerdown', 250, 300, { ctrlKey: true });
    send('pointermove', 250, 350, { ctrlKey: true });
    other((theirs) => theirs.change([{ ...b, locked: true }]));
    send('pointermove', 250, 400, { ctrlKey: true });
    send('pointerup', 250, 400, { ctrlKey: true });
    expect(board.elements.get('a')).toMatchObject({ y: box.y + 100 });
    expect(board.elements.get('b')).toMatchObject({ y: b.y, locked: true });
    expect(board.elements.get('arrow')).toMatchObject(ends);
  });

  test('stay attached to what is outside of the group', () => {
    const { board, drag } = inView([box, near('b', 300), attached]);
    drag([250, 300], [250, 400], { ctrlKey: true });
    expect(board.elements.get('a')).toMatchObject({ y: box.y + 100 });
    expect(board.elements.get('arrow')).toMatchObject(ends);
  });

  test('let go when no element of the group moves with them, as without a group', () => {
    const line = { ...attached, id: 'other', startBinding: null, endBinding: null };
    const { board, engine } = inView([near('a', 0), near('b', 300), attached, line]);
    engine.select(['arrow']);
    engine.nudge({ x: 0, y: 20 });
    engine.finishNudge();
    expect(board.elements.get('arrow')).toMatchObject({ startBinding: null, endBinding: null });
  });
});

describe('groups', () => {
  const one = { groupId: 'one' };
  const GROUPED = [near('a', 0, one), near('b', 150, one), near('c', 300)];

  test('a click, Shift and a marquee select and leave out all of one', () => {
    const { click, drag, engine, selected } = inView(GROUPED);
    click(250, 300);
    expect(selected()).toEqual(['a', 'b']);
    click(550, 300, { shiftKey: true });
    expect(selected()).toEqual(['a', 'b', 'c']);
    click(400, 300, { shiftKey: true });
    expect(selected()).toEqual(['c']);
    click(400, 300, { shiftKey: true });
    expect(selected()).toEqual(['a', 'b', 'c']);
    click(250, 300);
    expect(selected()).toEqual(['a', 'b']);
    engine.cancel();
    // Only one of the two is inside.
    drag([190, 200], [320, 400]);
    expect(selected()).toEqual(['a', 'b']);
  });

  test('dragging one moves all, as one step to undo', () => {
    const { drag, engine, get } = inView(GROUPED);
    drag([250, 300], [260, 300], { ctrlKey: true });
    expect([get('a').x, get('b').x, get('c').x]).toEqual([10, 160, 300]);
    engine.undo();
    expect([get('a').x, get('b').x]).toEqual([0, 150]);
  });

  test('grouping and ungrouping are one step to undo each', () => {
    const { board, engine, get } = inView([near('a', 0), near('b', 150), near('c', 300)]);
    engine.selectAll();
    engine.arrange('group');
    expect(get('a').groupId).toBe(get('c').groupId);
    engine.arrange('ungroup');
    expect(get('a').groupId).toBeNull();
    engine.undo();
    expect(get('a').groupId).toBeTruthy();
    engine.undo();
    expect(get('a').groupId ?? null).toBeNull();
    expect(board.canUndo).toBe(false);
  });

  test('a double click edits one, and emptying a text deletes only that one', () => {
    const notes = [near('a', 0, one), { ...text, ...one, x: 150, width: 100, height: 100 }];
    const { board, engine, selected, send } = inView(notes);
    send('dblclick', 400, 300);
    expect(engine.store.getState().editing?.id).toBe('text');
    engine.updateText('New');
    engine.finishEditing();
    expect(selected()).toEqual(['a', 'text']);
    engine.editElement('text');
    engine.updateText('');
    engine.finishEditing();
    expect([...board.elements.keys()]).toEqual(['a']);
    engine.select(['a']);
    expect(engine.store.getState().arrangeable.canUngroup).toBe(false);
  });

  test('copies are a group of their own', () => {
    const { board, engine, selection } = inView(GROUPED);
    engine.select(['a']);
    engine.duplicateSelection();
    const groups = selection().map((id) => board.elements.get(id)?.groupId);
    expect(groups).toHaveLength(2);
    expect(new Set([...groups, 'one']).size).toBe(2);
  });

  test('someone else adds to a selected group, and takes it apart during a drag', () => {
    const { get, other, selected, engine, send } = inView(GROUPED);
    engine.select(['a']);
    other((theirs) => theirs.change([near('c', 300, one)]));
    expect(selected()).toEqual(['a', 'b', 'c']);
    send('pointerdown', 250, 300);
    send('pointermove', 260, 300, { ctrlKey: true });
    other((theirs) => theirs.change([near('b', 150, { groupId: null })]));
    send('pointerup', 260, 300, { ctrlKey: true });
    expect(get('a')).toMatchObject({ x: 10, groupId: 'one' });
    // My drag had already started with it, and does not put it back in the group.
    expect(get('b')).toMatchObject({ x: 160, groupId: null });
  });

  test('two people group the same element: it is in one of the groups', () => {
    const { engine, get, other } = inView([near('a', 0), near('b', 150), near('c', 300)]);
    engine.select(['a', 'b']);
    engine.arrange('group');
    other((theirs) =>
      theirs.change([near('b', 150, { groupId: 'two' }), near('c', 300, { groupId: 'two' })]),
    );
    engine.select(['a']);
    expect(engine.selectedElements).toHaveLength(1);
    engine.undo();
    expect(get('b').groupId).toBe('two');
  });
});

describe('locks', () => {
  const locked = { locked: true };

  test('nothing changes a locked element, and it can be selected and copied', () => {
    const held = near('a', 0, locked);
    const { board, click, drag, engine, get, selected, selection } = inView([held]);
    click(250, 300);
    expect(selected()).toEqual(['a']);
    drag([250, 300], [280, 300], { ctrlKey: true });
    // Its corner and where the handle to rotate would be.
    drag([300, 350], [330, 380], { ctrlKey: true });
    click(250, 300);
    drag([250, 224], [330, 224], { ctrlKey: true });
    engine.select(['a']);
    expect(engine.nudge({ x: 5, y: 0 })).toBe(false);
    engine.setStyle({ fill: '#ff0000' });
    engine.setThickness(2);
    engine.arrange('front');
    engine.deleteSelection();
    expect(get('a')).toEqual(held);
    expect(board.canUndo).toBe(false);

    engine.duplicateSelection();
    const [copy = ''] = selection();
    expect(copy).not.toBe('a');
    expect(get(copy).locked).toBe(false);
    engine.nudge({ x: 5, y: 0 });
    engine.finishNudge();
    expect(get(copy)).toMatchObject({ x: 25 });
  });

  test('its text does not open', () => {
    const { engine, send } = inView([{ ...sticky, ...locked, x: 0, y: 0, height: 100 }]);
    send('dblclick', 250, 300);
    engine.selectAll();
    engine.select(['sticky']);
    engine.editSelection();
    engine.editElement('sticky');
    expect(engine.store.getState().editing).toBeNull();
  });

  test('a locked arrow has no handles', () => {
    const line: ArrowElement = {
      ...arrow,
      ...locked,
      start: { x: 0, y: 50 },
      end: { x: 200, y: 50 },
      points: [{ x: 50, y: 50 }],
    };
    const { board, click, drag, engine, send } = inView([line]);
    engine.select(['arrow']);
    drag([400, 300], [400, 200]);
    engine.select(['arrow']);
    drag([250, 300], [250, 200]);
    engine.select(['arrow']);
    send('dblclick', 250, 300);
    click(250, 300);
    engine.deleteSelection();
    expect(board.elements.get('arrow')).toEqual(line);
  });

  test('a marquee and select all leave it out, also when the rest of its group is in', () => {
    const one = { groupId: 'one' };
    const { drag, engine, selected } = inView([
      near('a', 0, { ...one, ...locked }),
      near('b', 150, one),
      near('c', 300),
    ]);
    drag([190, 200], [670, 400]);
    expect(selected()).toEqual(['b', 'c']);
    engine.selectAll();
    expect(selected()).toEqual(['b', 'c']);
    engine.select(['b']);
    expect(selected()).toEqual(['a', 'b']);
  });

  test('with both kinds, only the others change', () => {
    const { board, engine, get, drag } = inView([near('a', 0, locked), near('b', 150)]);
    const select = () => engine.select(['a', 'b']);
    select();
    drag([400, 300], [410, 300], { ctrlKey: true });
    select();
    engine.nudge({ x: 5, y: 0 });
    engine.finishNudge();
    // The corner of `b`, because the handles are only for it.
    drag([465, 350], [490, 375], { ctrlKey: true });
    engine.setStyle({ fill: '#ff0000' });
    expect(get('a')).toEqual(near('a', 0, locked));
    expect(get('b')).toMatchObject({ x: 165, width: 125, height: 125, fill: '#ff0000' });
    engine.deleteSelection();
    expect([...board.elements.keys()]).toEqual(['a']);
  });

  test('locking is one step to undo', () => {
    const { board, engine, get } = inView([near('a', 0), near('b', 150)]);
    engine.selectAll();
    engine.arrange('lock');
    expect([get('a').locked, get('b').locked]).toEqual([true, true]);
    engine.arrange('unlock');
    expect([get('a').locked, get('b').locked]).toEqual([false, false]);
    engine.undo();
    engine.undo();
    expect(get('a').locked).toBeFalsy();
    expect(board.canUndo).toBe(false);
  });

  test('a lock by someone else during a drag takes the element out of it', async () => {
    const { board, engine, get, other, send } = inView([near('a', 0), near('b', 150)]);
    engine.selectAll();
    send('pointerdown', 250, 300);
    send('pointermove', 260, 300, { ctrlKey: true });
    await nextFrame();
    other((theirs) => theirs.change([near('a', 0, locked)]));
    await nextFrame();
    expect(engine.elementOnScreen('a')).toMatchObject({ x: 0 });
    other((theirs) => theirs.change([near('b', 150, locked)]));
    send('pointermove', 280, 300, { ctrlKey: true });
    send('pointerup', 280, 300, { ctrlKey: true });
    expect(engine.elementOnScreen('b')).toMatchObject({ x: 150 });
    expect([get('a').x, get('b').x]).toEqual([0, 150]);
    expect(board.canUndo).toBe(false);
  });

  test('a lock by someone else ends the arrow keys', () => {
    const { engine, get, other } = inView([near('a', 0)]);
    engine.select(['a']);
    engine.nudge({ x: 5, y: 0 });
    other((theirs) => theirs.change([near('a', 0, locked)]));
    expect(engine.nudge({ x: 5, y: 0 })).toBe(false);
    engine.finishNudge();
    expect(get('a').x).toBe(0);
  });

  describe('by someone else, while a text is open', () => {
    // A small note would grow to fit its text.
    const tall = { ...sticky, height: 200 };
    const open = (element: CanvasElement) => {
      const parts = inView([element]);
      const { board, engine, other } = parts;
      const causes: string[] = [];
      engine.onElementsChange((_, cause) => causes.push(cause));
      engine.select([element.id]);
      engine.editSelection();
      const saved = () => board.elements.get(element.id);
      const lock = (more: object = {}) =>
        other((theirs) => theirs.change([{ ...element, ...locked, ...more } as CanvasElement]));
      return { ...parts, causes, lock, saved };
    };

    test.each([
      ['never locked before', tall],
      ['locked and unlocked before', { ...tall, locked: false }],
    ])('what was typed is saved, and the lock stays: %s', async (_, note) => {
      const { board, causes, engine, lock, saved } = open(note);
      engine.updateText('Mine');
      lock({ fill: '#ff0000' });
      await Promise.resolve();
      expect(engine.store.getState().editing).toBeNull();
      const theirs = { ...note, ...locked, fill: '#ff0000' };
      expect(saved()).toEqual({ ...theirs, text: 'Mine' });
      expect(causes).toEqual(['someoneElse', 'edit']);
      engine.undo();
      expect(saved()).toEqual(theirs);
      expect(board.canUndo).toBe(false);
    });

    test('uses the newest version when more changes arrive together', async () => {
      const { engine, lock, saved } = open(tall);
      engine.updateText('Mine');
      lock();
      lock({ x: 500 });
      await Promise.resolve();
      expect(saved()).toEqual({ ...tall, ...locked, x: 500, text: 'Mine' });
    });

    test('without typing, it only closes', async () => {
      const { board, engine, lock, saved } = open(tall);
      lock();
      await Promise.resolve();
      expect(engine.store.getState().editing).toBeNull();
      expect(saved()).toEqual({ ...tall, ...locked });
      expect(board.canUndo).toBe(false);
    });

    test('a text that was emptied keeps what it had, also on screen', async () => {
      const { board, engine, lock } = open(text);
      engine.updateText('');
      lock();
      await Promise.resolve();
      expect(engine.store.getState().editing).toBeNull();
      expect(board.elements.get('text')).toEqual({ ...text, ...locked });
      expect(engine.elementOnScreen('text')).toEqual({ ...text, ...locked });
      expect(board.canUndo).toBe(false);
    });

    test('a note can be saved empty', async () => {
      const { engine, lock, saved } = open(tall);
      engine.updateText('');
      lock();
      await Promise.resolve();
      expect(saved()).toEqual({ ...tall, ...locked, text: '' });
    });

    test('nothing is written after a deletion, or when the board closes', async () => {
      const deleted = open(tall);
      deleted.engine.updateText('Mine');
      deleted.lock();
      deleted.other((theirs) => theirs.change([], ['sticky']));
      await Promise.resolve();
      expect(deleted.board.elements.size).toBe(0);
      const closed = open(tall);
      closed.engine.updateText('Mine');
      closed.lock();
      closed.engine.destroy();
      await Promise.resolve();
      expect(closed.saved()).toEqual({ ...tall, ...locked });
    });
  });
});

describe('order and alignment', () => {
  const ROW = [near('a', 0), near('b', 110, { y: 20 }), near('c', 300)];

  test.each(['front', 'back', 'bottom', 'spaceAcross'] as const)('%s is one step', (action) => {
    const { board, engine, get } = inView(ROW);
    engine.selectAll();
    if (action === 'front' || action === 'back') engine.select([action === 'front' ? 'a' : 'c']);
    engine.arrange(action);
    expect([get('a'), get('b'), get('c')]).not.toEqual(ROW);
    engine.undo();
    expect([get('a'), get('b'), get('c')]).toEqual(ROW);
    expect(board.canUndo).toBe(false);
  });

  test('someone else moves one while I align another, and both changes stay', () => {
    const { engine, get, other } = inView(ROW);
    engine.select(['a', 'b']);
    engine.arrange('top');
    other((theirs) => theirs.change([{ ...near('b', 500), y: get('b').y, fill: '#ff0000' }]));
    expect(get('b')).toMatchObject({ x: 500, y: 0, fill: '#ff0000' });
    engine.undo();
    expect(get('b')).toMatchObject({ x: 500, y: 20, fill: '#ff0000' });
  });

  test('ends what is in progress first: a drag is dropped and a text is kept', () => {
    const { board, engine, get, send } = inView([...ROW, { ...sticky, x: 600 }]);
    engine.select(['a', 'c']);
    send('pointerdown', 250, 300);
    send('pointermove', 290, 300, { ctrlKey: true });
    engine.arrange('group');
    expect(get('a')).toMatchObject({ x: 0, groupId: get('c').groupId });
    send('pointerup', 290, 300);
    engine.select(['sticky']);
    engine.editSelection();
    engine.updateText('New');
    engine.arrange('lock');
    expect(board.elements.get('sticky')).toMatchObject({ text: 'New', locked: true });
  });

  test('a viewer cannot', () => {
    const { board, engine } = inView(ROW, true);
    const before = [...board.elements.values()];
    engine.selectAll();
    for (const action of ['front', 'back', 'group', 'lock', 'left', 'spaceAcross'] as const)
      engine.arrange(action);
    expect([...board.elements.values()]).toEqual(before);
  });
});

describe('erasing', () => {
  const box = (id: string, x: number, more: Partial<RectangleElement> = {}): RectangleElement => ({
    ...rectangle,
    id,
    x,
    y: 100,
    width: 50,
    height: 50,
    ...more,
  });
  const row = [box('a', 100), box('b', 200), box('c', 300)];

  /** With the eraser, and world coordinates that are the same as the ones of the screen. */
  function erasing(elements: CanvasElement[] = row, readOnly = false) {
    const board = setup(elements, readOnly);
    // What is see-through is painted on a sheet first, and then copied to the board.
    Object.assign(board.context, { drawImage: vi.fn() });
    board.engine.showView({ x: 400, y: 300, zoom: 1 });
    board.engine.setTool('eraser');
    const ids = () => [...board.board.elements.keys()].sort();
    const opacity = (id: string) => board.engine.elementOnScreen(id)?.opacity ?? 1;
    const press = async (from: [number, number], to: [number, number]) => {
      board.send('pointerdown', ...from);
      board.send('pointermove', ...to);
      await nextFrame();
    };
    return { ...board, ids, opacity, press };
  }

  test('a drag fades what it touches, and takes all of it away in one step', async () => {
    const { board, engine, ids, opacity, press, send } = erasing();
    await press([90, 125], [260, 125]);
    expect(['a', 'b', 'c'].map(opacity)).toEqual([0.25, 0.25, 1]);
    // Nothing is written until the button is released.
    expect(ids()).toEqual(['a', 'b', 'c']);
    expect(board.canUndo).toBe(false);
    send('pointerup', 260, 125);
    expect(ids()).toEqual(['c']);
    expect(engine.store.getState().tool).toBe('eraser');
    engine.undo();
    expect(ids()).toEqual(['a', 'b', 'c']);
    expect(['a', 'b'].map(opacity)).toEqual([1, 1]);
    expect(board.canUndo).toBe(false);
  });

  test('one fast move does not jump over anything', () => {
    const { drag, ids } = erasing();
    drag([10, 125], [700, 125]);
    expect(ids()).toEqual([]);
  });

  test('the release counts, also away from the last move', () => {
    const { ids, send } = erasing();
    send('pointerdown', 90, 125);
    send('pointerup', 260, 125);
    expect(ids()).toEqual(['c']);
  });

  test('a click erases what is under it, and on the empty board nothing', () => {
    const { board, click, ids } = erasing();
    click(600, 500);
    expect(board.canUndo).toBe(false);
    click(225, 125);
    expect(ids()).toEqual(['a', 'c']);
  });

  test('Escape brings everything back, and nothing was written', async () => {
    const { board, engine, ids, opacity, press, send } = erasing();
    await press([90, 125], [360, 125]);
    engine.cancel();
    send('pointerup', 360, 125);
    expect(ids()).toEqual(['a', 'b', 'c']);
    expect(['a', 'b', 'c'].map(opacity)).toEqual([1, 1, 1]);
    expect(board.canUndo).toBe(false);
    expect(engine.store.getState().tool).toBe('eraser');
  });

  test('an element that was already see-through fades from there', async () => {
    const { opacity, press } = erasing([box('a', 100, { opacity: 0.4 })]);
    await press([90, 125], [120, 125]);
    expect(opacity('a')).toBeCloseTo(0.1);
  });

  test('a locked element stays, also in a group that goes away', async () => {
    const one = { groupId: 'one' };
    const { drag, engine, ids, opacity, press, send } = erasing([
      box('a', 100, one),
      box('b', 200, { ...one, locked: true }),
      box('c', 300, one),
      box('d', 400, { locked: true }),
    ]);
    await press([425, 90], [425, 160]);
    send('pointerup', 425, 160);
    expect(ids()).toEqual(['a', 'b', 'c', 'd']);
    await press([125, 90], [125, 160]);
    expect(['a', 'b', 'c'].map(opacity)).toEqual([0.25, 1, 0.25]);
    send('pointerup', 125, 160);
    expect(ids()).toEqual(['b', 'd']);
    engine.undo();
    // Touching the locked one leaves its group alone too.
    await press([225, 90], [225, 160]);
    expect(['a', 'b', 'c'].map(opacity)).toEqual([1, 1, 1]);
    send('pointerup', 225, 160);
    expect(ids()).toEqual(['a', 'b', 'c', 'd']);
    drag([90, 125], [500, 125]);
    expect(ids()).toEqual(['b', 'd']);
  });

  test('an arrow attached to what goes away stays where it was', () => {
    const attached: ArrowElement = {
      ...arrow,
      start: { x: 125, y: 400 },
      startBinding: null,
      endBinding: 'a',
    };
    const { board, click, engine, ids } = erasing([...row, attached]);
    const before = engine.elementOnScreen('arrow') as ArrowElement;
    click(125, 125);
    expect(ids()).toEqual(['arrow', 'b', 'c']);
    expect(board.elements.get('arrow')).toMatchObject({ end: before.end, endBinding: null });
  });

  test('space and the middle button still pan', () => {
    const { board, camera, drag } = erasing();
    drag([125, 125], [145, 135], { button: 1 });
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    drag([105, 115], [125, 125]);
    expect(camera()).toMatchObject({ x: -40, y: -20 });
    expect(board.canUndo).toBe(false);
  });

  test('a viewer has no eraser', () => {
    const { board, click, engine } = erasing(row, true);
    expect(engine.store.getState().tool).toBe('select');
    click(125, 125);
    expect(board.elements.size).toBe(3);
  });

  test('has no element to add, and no style to change', () => {
    const { board, engine } = erasing();
    engine.addInMiddle();
    engine.setStyle({ stroke: '#ff0000' });
    expect(board.canUndo).toBe(false);
  });

  test('what someone else moves keeps its mark', async () => {
    const { ids, opacity, other, press, send } = erasing();
    await press([90, 125], [160, 125]);
    other((theirs) => theirs.change([box('a', 600)]));
    expect(opacity('a')).toBe(0.25);
    await nextFrame();
    expect(opacity('a')).toBe(0.25);
    send('pointerup', 160, 125);
    expect(ids()).toEqual(['b', 'c']);
  });

  test.each([
    ['locks', (theirs: BoardDocument) => theirs.change([box('a', 100, { locked: true })])],
    ['deletes', (theirs: BoardDocument) => theirs.change([], ['a'])],
  ])('what someone else %s loses its mark, and the rest goes on', async (_, change) => {
    const { engine, opacity, other, press, send, board } = erasing();
    await press([90, 125], [160, 125]);
    other(change);
    expect(opacity('a')).toBe(1);
    send('pointermove', 260, 125);
    await nextFrame();
    expect(opacity('b')).toBe(0.25);
    send('pointerup', 260, 125);
    expect(board.elements.has('b')).toBe(false);
    // Only this person's erasing is undone, and not what the other one did.
    engine.undo();
    expect(board.elements.has('b')).toBe(true);
    expect(board.elements.get('a')?.locked ?? 'gone').toBe(_ === 'locks' ? true : 'gone');
  });

  test('what someone else deletes while it is selected does not end the gesture', async () => {
    const { engine, other, press, send, ids } = erasing();
    engine.select(['c']);
    await press([90, 125], [160, 125]);
    other((theirs) => theirs.change([], ['c']));
    send('pointerup', 160, 125);
    expect(ids()).toEqual(['b']);
  });
});

describe('pointing with the laser', () => {
  /** World coordinates are the same as the ones of the screen, and there is a square at (100, 100). */
  function pointing(readOnly = false) {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const board = setup([{ ...square('a', 100), y: 100 }], readOnly);
    board.engine.showView({ x: 400, y: 300, zoom: 1 });
    board.engine.setTool('laser');
    const xs = () => board.engine.laser.points.map(({ x }) => x);
    return { ...board, xs };
  }

  test('each part goes away after a second, also while the button is down', () => {
    const { engine, send, xs } = pointing();
    send('pointerdown', 150, 150);
    vi.advanceTimersByTime(500);
    send('pointermove', 250, 150);
    expect(xs()).toEqual([150, 250]);
    vi.advanceTimersByTime(600);
    expect(xs()).toEqual([250]);
    send('pointermove', 300, 150);
    send('pointerup', 350, 150);
    expect(xs()).toEqual([250, 300, 350]);
    vi.advanceTimersByTime(1_100);
    expect(xs()).toEqual([]);
    expect(engine.store.getState().tool).toBe('laser');
  });

  test('touches neither the document nor the selection', () => {
    const { board, drag, engine, last, selection } = pointing();
    const before = last();
    engine.select(['a']);
    drag([150, 150], [400, 400]);
    expect(selection()).toEqual(['a']);
    expect(last()).toEqual(before);
    expect(board.canUndo).toBe(false);
    drag([600, 400], [700, 400]);
    expect(selection()).toEqual(['a']);
  });

  test('highlights nothing under it', () => {
    const { context, engine, send } = pointing();
    vi.advanceTimersByTime(100);
    context.stroke.mockClear();
    send('pointermove', 150, 150);
    vi.advanceTimersByTime(100);
    send('pointerdown', 150, 150);
    send('pointermove', 160, 160);
    vi.advanceTimersByTime(100);
    expect(context.stroke).not.toHaveBeenCalled();
    // With the other tool it does.
    send('pointerup', 160, 160);
    engine.setTool('select');
    vi.advanceTimersByTime(100);
    expect(context.stroke).toHaveBeenCalled();
  });

  test('asks for no frames once the trail is gone', () => {
    const { drag } = pointing();
    drag([150, 150], [250, 150]);
    vi.advanceTimersByTime(1_100);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('a new press does not continue the trail from before', () => {
    const { drag, send, xs } = pointing();
    drag([150, 150], [250, 150]);
    send('pointerdown', 600, 150);
    expect(xs()).toEqual([600]);
  });

  test('Escape drops the trail, and then the tool', () => {
    const { engine, send, xs } = pointing();
    send('pointerdown', 150, 150);
    send('pointermove', 250, 150);
    engine.cancel();
    expect(xs()).toEqual([]);
    expect(engine.store.getState().tool).toBe('laser');
    engine.cancel();
    expect(engine.store.getState().tool).toBe('select');
  });

  test('space and the middle button still pan', () => {
    const { camera, drag, xs } = pointing();
    drag([300, 300], [340, 290], { button: 1 });
    expect(camera()).toMatchObject({ x: -40, y: 10 });
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    drag([300, 300], [340, 290]);
    expect(camera()).toMatchObject({ x: -80, y: 20 });
    expect(xs()).toEqual([]);
  });

  test('a pinch zooms and drops the trail, also one that was finished', () => {
    const { camera, send, xs } = pointing();
    const touch = (pointerId: number) => ({ pointerId, pointerType: 'touch' });
    const pinch = () => {
      send('pointerdown', 500, 300, touch(2));
      expect(xs()).toEqual([]);
      send('pointermove', 600, 300, touch(2));
      vi.advanceTimersByTime(50);
      expect(xs()).toEqual([]);
      for (const id of [1, 2]) send('pointerup', 600, 300, touch(id));
    };
    send('pointerdown', 300, 300, touch(1));
    send('pointermove', 400, 300, touch(1));
    expect(xs()).toHaveLength(2);
    pinch();
    expect(camera().zoom).toBeCloseTo(2);

    send('pointerdown', 300, 300, touch(1));
    send('pointerup', 400, 300, touch(1));
    expect(xs()).toHaveLength(2);
    send('pointerdown', 400, 300, touch(1));
    pinch();
  });

  test('a page that is hidden drops the trail, because it gets no frames', () => {
    const { send, xs } = pointing();
    send('pointerdown', 150, 150);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(xs()).toEqual([]);
  });

  test('a viewer has no laser', () => {
    const { drag, engine, xs } = pointing(true);
    expect(engine.store.getState().tool).toBe('select');
    drag([150, 150], [250, 150]);
    expect(xs()).toEqual([]);
  });
});

describe('two fingers', () => {
  /** Fingers by number, as a touch screen sends them. */
  function touching(elements?: CanvasElement[], readOnly?: boolean) {
    const board = setup(elements, readOnly);
    const { overlay, send } = board;
    const init = (pointerId: number): PointerEventInit => ({ pointerId, pointerType: 'touch' });
    const put = (id: number, x: number, y: number, more: PointerEventInit = {}) =>
      send('pointerdown', x, y, { ...init(id), ...more });
    const slide = (id: number, x: number, y: number) => send('pointermove', x, y, init(id));
    const lift = (id: number, x = 0, y = 0) => {
      for (const type of ['pointerup', 'lostpointercapture', 'pointerleave'])
        send(type, x, y, init(id));
    };
    /** With one finger, from (100, 100). */
    const stroke = (id = 9) => {
      board.engine.setTool('freehand');
      const before = board.board.elements.size;
      put(id, 100, 100);
      slide(id, 150, 150);
      slide(id, 200, 120);
      lift(id, 200, 120);
      return board.board.elements.size - before;
    };
    const world = (x: number, y: number) => screenToWorld(board.camera(), { x, y });
    return { ...board, overlay, put, slide, lift, stroke, world };
  }

  test('zoom and move at once, and the point under the middle stays there', async () => {
    const { camera, put, slide, world } = touching();
    put(1, 300, 300);
    put(2, 400, 300);
    const middle = world(350, 300);
    slide(1, 250, 200);
    slide(2, 450, 200);
    await nextFrame();
    expect(camera().zoom).toBeCloseTo(2);
    expect(world(350, 200).x).toBeCloseTo(middle.x);
    expect(world(350, 200).y).toBeCloseTo(middle.y);
    slide(1, 350, 250);
    slide(2, 450, 250);
    await nextFrame();
    expect(camera().zoom).toBeCloseTo(1);
    expect(world(400, 250).x).toBeCloseTo(middle.x);
    expect(world(400, 250).y).toBeCloseTo(middle.y);
  });

  test('the camera changes and the board is drawn once per frame', async () => {
    const { context, engine, put, slide } = touching();
    put(1, 300, 300);
    put(2, 400, 300);
    await nextFrame();
    let changes = 0;
    engine.store.subscribe((state, before) => {
      if (state.camera !== before.camera) changes++;
    });
    context.setTransform.mockClear();
    slide(1, 299, 300);
    slide(2, 401, 300);
    await nextFrame();
    const once = context.setTransform.mock.calls.length;
    expect(once).toBeGreaterThan(0);
    context.setTransform.mockClear();
    for (let step = 1; step <= 5; step++) {
      slide(1, 299 - step, 300);
      slide(2, 401 + step, 300);
    }
    expect(changes).toBe(1);
    await nextFrame();
    await nextFrame();
    expect(changes).toBe(2);
    expect(context.setTransform).toHaveBeenCalledTimes(once);
  });

  test('stop at the limits of the zoom, where they still move the board', async () => {
    const { camera, engine, put, slide, world } = touching();
    for (const [zoom, limit, end] of [
      [15, MAX_ZOOM, 700],
      [0.021, MIN_ZOOM, 130],
    ] as const) {
      engine.showView({ x: 5_000, y: 0, zoom });
      put(1, 100, 300, { isPrimary: true });
      put(2, 300, 300);
      const middle = world(200, 300);
      slide(2, end, 300);
      await nextFrame();
      expect(camera().zoom).toBe(limit);
      expect(world((100 + end) / 2, 300).x).toBeCloseTo(middle.x);
      slide(1, 100, 350);
      slide(2, end, 350);
      await nextFrame();
      expect(camera().zoom).toBe(limit);
      expect(world((100 + end) / 2, 350).y).toBeCloseTo(middle.y);
    }
  });

  test('at the same point do not make a huge zoom', async () => {
    const { camera, put, slide } = touching();
    put(1, 300, 300);
    put(2, 300, 300);
    slide(2, 301, 300);
    await nextFrame();
    expect(camera().zoom).toBe(1);
    slide(2, 300, 300);
    await nextFrame();
    expect(camera()).toEqual({ x: 4_650, y: -250, zoom: 1 });
  });

  test.each(['freehand', 'rectangle', 'arrow', 'text', 'sticky', 'eraser', 'laser'] as const)(
    'drop what the first one started with the tool %s',
    async (tool) => {
      const { board, engine, last, lift, put, selection, slide } = touching();
      engine.select(['left']);
      engine.setTool(tool);
      put(1, 340, 300);
      slide(1, 460, 320);
      put(2, 600, 300);
      slide(2, 650, 300);
      lift(1);
      lift(2);
      expect(board.elements.size).toBe(3);
      expect(last()?.id).toBe('right');
      expect(board.canUndo).toBe(false);
      expect(selection()).toEqual(['left']);
      expect(engine.store.getState()).toMatchObject({ editing: null, tool });
      expect(engine.elementOnScreen('middle')).toEqual(board.elements.get('middle'));
    },
  );

  test('put a moved element back, and the selection from before', () => {
    const { board, engine, lift, put, selection, slide } = touching();
    engine.select(['left']);
    put(1, 400, 300);
    slide(1, 460, 320);
    expect(selection()).toEqual(['middle']);
    put(2, 600, 300);
    expect(selection()).toEqual(['left']);
    lift(1, 460, 320);
    lift(2, 600, 300);
    expect(engine.elementOnScreen('middle')).toMatchObject({ x: 5_000, y: 0 });
    expect(board.canUndo).toBe(false);
  });

  test('an element that the first one only pressed is not selected', () => {
    const { lift, put, selection } = touching();
    put(1, 400, 300);
    expect(selection()).toEqual(['middle']);
    put(2, 600, 300);
    lift(2);
    lift(1, 400, 300);
    expect(selection()).toEqual([]);
  });

  test('the one that is left does nothing until it is lifted, and then one draws', async () => {
    const { board, camera, engine, lift, put, slide, stroke } = touching();
    engine.setTool('freehand');
    put(1, 300, 300);
    put(2, 400, 300);
    slide(2, 500, 300);
    lift(1);
    const before = camera();
    expect(before.zoom).toBeCloseTo(2);
    slide(2, 700, 500);
    await nextFrame();
    lift(2, 700, 500);
    expect(camera()).toBe(before);
    expect(board.canUndo).toBe(false);
    expect(stroke()).toBe(1);
  });

  test('a third one is ignored, and one that comes back pinches again', async () => {
    const { board, camera, lift, put, slide, stroke } = touching();
    put(1, 300, 300);
    put(2, 400, 300);
    const before = camera();
    put(3, 600, 500);
    slide(3, 100, 100);
    await nextFrame();
    expect(camera()).toBe(before);
    lift(3);
    lift(1);
    put(4, 300, 300);
    slide(4, 200, 300);
    await nextFrame();
    expect(camera().zoom).toBeCloseTo(2);
    lift(4);
    lift(2);
    expect(board.canUndo).toBe(false);
    expect(stroke()).toBe(1);
  });

  test('a viewer can do it too', async () => {
    const { board, camera, put, slide } = touching(SQUARES, true);
    put(1, 400, 300);
    put(2, 500, 300);
    slide(2, 600, 300);
    await nextFrame();
    expect(camera().zoom).toBeCloseTo(2);
    expect(board.canUndo).toBe(false);
  });

  test('what was being typed is kept', () => {
    const { board, click, engine, last, lift, put } = touching();
    engine.setTool('text');
    click(100, 100);
    engine.updateText('Hi');
    put(1, 300, 400);
    put(2, 500, 400);
    lift(1);
    lift(2);
    expect(last()).toMatchObject({ type: 'text', text: 'Hi' });
    expect(engine.store.getState().editing).toBeNull();
    engine.undo();
    expect(board.elements.size).toBe(3);
  });

  test('Escape ends it, and the fingers do nothing more', async () => {
    const { camera, engine, lift, put, slide, stroke } = touching();
    put(1, 300, 300);
    put(2, 400, 300);
    engine.cancel();
    const before = camera();
    slide(2, 600, 300);
    await nextFrame();
    expect(camera()).toBe(before);
    lift(1);
    lift(2);
    expect(stroke()).toBe(1);
  });

  test('the cursor of the others stays on the same point of the board', async () => {
    const { engine, lift, put, send, slide, world } = touching();
    put(1, 300, 300);
    put(2, 400, 300);
    const middle = world(350, 300);
    const seen: unknown[] = [];
    engine.onPointerMove(() => seen.push(engine.pointer));
    expect(engine.pointer).toEqual(middle);
    slide(1, 200, 250);
    slide(2, 500, 350);
    // A mouse that moves over the board at the same time.
    send('pointermove', 10, 10, { pointerId: 50, pointerType: 'mouse' });
    await nextFrame();
    expect(engine.pointer?.x).toBeCloseTo(middle.x);
    expect(engine.pointer?.y).toBeCloseTo(middle.y);
    lift(1);
    slide(2, 700, 500);
    await nextFrame();
    expect(engine.pointer?.x).toBeCloseTo(middle.x);
    expect(seen).toEqual([]);
    lift(2);
    expect(engine.pointer).toBeNull();
  });

  describe('a finger that is gone is not counted', () => {
    type Board = ReturnType<typeof touching>;
    const touch = (pointerId: number) => ({ pointerId, pointerType: 'touch' });
    const losses: [string, (board: Board, id: number) => void][] = [
      ['pointercancel', ({ send }, id) => send('pointercancel', 0, 0, touch(id))],
      ['lostpointercapture', ({ send }, id) => send('lostpointercapture', 0, 0, touch(id))],
      ['leaving the screen', ({ lift }, id) => lift(id, -5, -5)],
    ];

    test.each(losses)('%s of the only one', (_, lose) => {
      const board = touching();
      board.engine.setTool('freehand');
      board.put(1, 300, 300);
      board.slide(1, 350, 300);
      lose(board, 1);
      const before = board.camera();
      expect(board.stroke()).toBe(1);
      expect(board.camera()).toBe(before);
    });

    test.each(losses)('%s of each one of two', async (_, lose) => {
      for (const order of [
        [1, 2],
        [2, 1],
      ] as const) {
        const board = touching();
        board.put(1, 300, 300);
        board.put(2, 400, 300);
        lose(board, order[0]);
        const before = board.camera();
        board.slide(order[1], 600, 500);
        await nextFrame();
        expect(board.camera()).toBe(before);
        lose(board, order[1]);
        expect(board.stroke()).toBe(1);
        expect(board.camera()).toBe(before);
      }
    });

    test.each([1, 2])('the window loses the focus with %d of them', async (count) => {
      const { board, camera, engine, lift, put, slide, stroke } = touching();
      engine.setTool('freehand');
      for (let id = 1; id <= count; id++) put(id, 200 + id * 100, 300);
      slide(1, 320, 320);
      window.dispatchEvent(new Event('blur'));
      expect(engine.pointer).toBeNull();
      const before = camera();
      expect(stroke()).toBe(1);
      // They were still there, and come back to life.
      slide(1, 500, 500);
      await nextFrame();
      lift(1);
      expect(camera()).toBe(before);
      expect(board.elements.size).toBe(4);
      expect(stroke()).toBe(1);
    });

    test('one that left without any event', () => {
      const { board, engine, lift, put, slide } = touching();
      engine.setTool('freehand');
      put(1, 300, 300, { isPrimary: true });
      put(2, 400, 300);
      put(3, 100, 100, { isPrimary: true });
      slide(3, 200, 200);
      lift(3, 200, 200);
      expect(board.elements.size).toBe(4);
    });

    test('one on a button', () => {
      const { camera, engine, lift, overlay, put, slide, board } = touching();
      const button = document.createElement('button');
      overlay.parentElement?.append(button);
      const press = (type: string, id: number) =>
        button.dispatchEvent(new PointerEvent(type, { ...touch(id), bubbles: true }));
      const before = camera();
      engine.setTool('freehand');
      press('pointerdown', 7);
      put(1, 100, 100);
      press('pointerdown', 8);
      slide(1, 200, 200);
      lift(1, 200, 200);
      expect(board.elements.size).toBe(4);
      expect(camera()).toBe(before);
    });
  });

  test('the palm of the hand does not end the stroke of a pen, and is not a pinch', async () => {
    const { board, camera, engine, last, lift, put, send, slide, stroke } = touching();
    const pen = { pointerId: 20, pointerType: 'pen' };
    const before = camera();
    engine.setTool('freehand');
    send('pointerdown', 100, 100, pen);
    put(1, 500, 500, { isPrimary: true });
    put(2, 560, 500);
    send('pointermove', 150, 150, pen);
    slide(1, 510, 520);
    slide(2, 600, 520);
    await nextFrame();
    lift(2);
    expect(engine.pointer).toEqual({ x: 4_800, y: -100 });
    send('pointermove', 200, 100, pen);
    send('pointerup', 200, 100, pen);
    expect(board.elements.size).toBe(4);
    expect(last()).toMatchObject({ type: 'freehand' });
    expect(camera()).toBe(before);
    lift(1);
    expect(stroke()).toBe(1);
  });

  test.each([1, 2])('a pen draws when %d points of the palm were there before', async (count) => {
    const { board, camera, engine, last, lift, put, send, slide, stroke } = touching();
    const pen = { pointerId: 20, pointerType: 'pen' };
    engine.setTool('freehand');
    for (let id = 1; id <= count; id++) put(id, 400 + id * 60, 500, { isPrimary: id === 1 });
    slide(1, 440, 510);
    await nextFrame();
    const before = camera();
    send('pointerdown', 100, 100, pen);
    send('pointermove', 150, 150, pen);
    slide(count, 700, 550);
    await nextFrame();
    lift(count, 700, 550);
    expect(engine.pointer).toEqual(screenToWorld(before, { x: 150, y: 150 }));
    send('pointermove', 200, 100, pen);
    send('pointerup', 200, 100, pen);
    lift(1);
    expect(camera()).toBe(before);
    expect(board.elements.size).toBe(4);
    const start = screenToWorld(before, { x: 100, y: 100 });
    expect(last()).toMatchObject({ type: 'freehand', x: expect.closeTo(start.x) });
    expect(stroke()).toBe(1);
  });

  test('a mouse and a finger are not a pinch, in any order', async () => {
    const { board, camera, lift, put, send, slide } = touching();
    const mouse = { pointerId: 20, pointerType: 'mouse' };
    const before = camera();
    put(1, 100, 500);
    send('pointerdown', 400, 300, mouse);
    send('pointermove', 460, 300, mouse);
    slide(1, 101, 501);
    await nextFrame();
    send('pointerup', 460, 300, mouse);
    lift(1);
    send('pointerdown', 400, 300, mouse);
    put(2, 100, 500);
    send('pointermove', 460, 320, { ...mouse, ctrlKey: true });
    lift(2);
    send('pointerup', 460, 320, { ...mouse, ctrlKey: true });
    expect(camera()).toBe(before);
    expect(board.elements.get('middle')).toMatchObject({ x: 5_060, y: 20 });
  });

  test('a mouse does not draw during a pinch', async () => {
    const { board, camera, engine, lift, put, send, slide } = touching();
    engine.setTool('freehand');
    put(1, 300, 300);
    put(2, 400, 300);
    const middle = engine.pointer;
    const mouse = { pointerId: 20, pointerType: 'mouse' };
    send('pointerdown', 100, 100, mouse);
    expect(engine.pointer).toBe(middle);
    send('pointermove', 200, 200, mouse);
    send('pointerup', 200, 200, mouse);
    slide(2, 500, 300);
    await nextFrame();
    expect(camera().zoom).toBeCloseTo(2);
    lift(1);
    lift(2);
    expect(board.canUndo).toBe(false);
  });

  describe('on the trackpad, in Safari', () => {
    const gesture = (target: HTMLElement, type: string, scale: number, init: object = {}) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, { scale, clientX: 200, clientY: 100, ...init });
      target.dispatchEvent(event);
      return event;
    };

    test('zoom the board around the cursor, and not the page', () => {
      const { camera, overlay, world } = touching();
      const before = world(200, 100);
      const events = [
        gesture(overlay, 'gesturestart', 1),
        gesture(overlay, 'gesturechange', 1.5),
        gesture(overlay, 'gesturechange', 2),
        gesture(overlay, 'gestureend', 2),
        // Safari can send it twice.
        gesture(overlay, 'gestureend', 2),
      ];
      expect(events.every(({ defaultPrevented }) => defaultPrevented)).toBe(true);
      expect(camera().zoom).toBeCloseTo(2);
      expect(world(200, 100).x).toBeCloseTo(before.x);
      expect(world(200, 100).y).toBeCloseTo(before.y);
      gesture(overlay, 'gesturestart', 1);
      gesture(overlay, 'gesturechange', 0.5);
      expect(camera().zoom).toBeCloseTo(1);
    });

    test('without a position, zoom around the middle, and a scale of zero does nothing', () => {
      const { camera, overlay, world } = touching();
      const before = world(400, 300);
      gesture(overlay, 'gesturestart', 1);
      gesture(overlay, 'gesturechange', 0);
      gesture(overlay, 'gesturechange', 2, { clientX: undefined, clientY: undefined });
      expect(camera().zoom).toBeCloseTo(2);
      expect(world(400, 300).x).toBeCloseTo(before.x);
    });

    test('on an iPad, fingers that send both do not zoom twice', async () => {
      const { camera, lift, overlay, put, slide } = touching();
      put(1, 300, 300);
      put(2, 400, 300);
      expect(gesture(overlay, 'gesturestart', 1).defaultPrevented).toBe(true);
      slide(2, 500, 300);
      gesture(overlay, 'gesturechange', 2);
      await nextFrame();
      expect(camera().zoom).toBeCloseTo(2);
      lift(1);
      lift(2);
      gesture(overlay, 'gesturechange', 3);
      gesture(overlay, 'gestureend', 3);
      expect(camera().zoom).toBeCloseTo(2);
    });

    test('the palm under a pen does not zoom', () => {
      const { camera, overlay, send } = touching();
      send('pointerdown', 100, 100, { pointerId: 20, pointerType: 'pen' });
      gesture(overlay, 'gesturestart', 1);
      gesture(overlay, 'gesturechange', 2);
      expect(camera().zoom).toBe(1);
    });
  });
});

describe('an arrow with right angles', () => {
  /** On the screen, `from` is from (100, 100) to (200, 200), and `to` is 300 to its right. */
  const from: RectangleElement = { ...square('from', 100), y: 100 };
  const to: RectangleElement = { ...square('to', 400), y: 140, z: 1 };
  const between: ArrowElement = { ...elbow, z: 2 };

  function connected(elements: CanvasElement[] = [from, to, between], readOnly = false) {
    const parts = setup(elements, readOnly);
    parts.engine.showView({ x: 400, y: 300, zoom: 1 });
    const { board, engine } = parts;
    const path = (id = 'elbow') => arrowPoints(engine.elementOnScreen(id) as ArrowElement);
    /** Every element is what the schema knows and nothing else. */
    const expectClean = () => {
      for (const element of board.elements.values())
        expect(elementSchema.parse(element)).toEqual(element);
      expect(JSON.stringify([...board.elements.values()])).not.toContain('corners');
      const arrows = [...board.elements.values()].filter(({ type }) => type === 'arrow');
      const known = [...Object.keys(elbow), 'groupId', 'locked'];
      for (const each of arrows)
        for (const key of Reflect.ownKeys(each)) expect(known).toContain(key);
    };
    return { ...parts, expectClean, path };
  }

  test('follows a shape that is moved, resized and turned, and is not written', () => {
    const { board, drag, engine, path } = connected();
    const saved = board.elements.get('elbow');
    expect(path()).toEqual([at(204, 150), at(300, 150), at(300, 190), at(396, 190)]);
    drag([450, 190], [450, 450], { ctrlKey: true });
    expect(path().at(-1)?.y).toBe(396);
    engine.select(['to']);
    drag([500, 500], [560, 560], { ctrlKey: true });
    expect(path().at(-1)).toEqual(at(480, 396));
    // From the handle over its middle to its right.
    drag([480, 374], [600, 480], { ctrlKey: true });
    expect(board.elements.get('to')).toMatchObject({ rotation: expect.closeTo(Math.PI / 2) });
    for (const [index, point] of path().entries()) {
      const next = path()[index + 1] ?? point;
      expect(point.x === next.x || point.y === next.y).toBe(true);
    }
    expect(board.elements.get('elbow')).toBe(saved);
  });

  test('is worked out on every step of a drag', async () => {
    const { path, send } = connected();
    send('pointerdown', 450, 190);
    for (const y of [300, 400, 500]) {
      send('pointermove', 450, y, { ctrlKey: true });
      await nextFrame();
      expect(path().at(-1)?.y).toBe(y - 54);
    }
    send('pointerup', 450, 500, { ctrlKey: true });
  });

  test('someone else moves a shape, and nothing is written here', () => {
    const { doc, other, path } = connected();
    const updates = vi.fn();
    doc.on('update', (_: Uint8Array, origin: unknown) => origin !== 'other' && updates());
    other((theirs) => theirs.change([{ ...to, y: 600 }]));
    expect(path().at(-1)).toEqual(at(450, 596));
    expect(updates).not.toHaveBeenCalled();
  });

  test('opening a board writes nothing', async () => {
    const { doc, engine } = connected();
    const before = Y.encodeStateAsUpdate(doc);
    engine.zoomToFit();
    await nextFrame();
    new BoardDocument([], doc);
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
  });

  test.each<[string, (parts: ReturnType<typeof connected>) => void, number]>([
    [
      'duplicating',
      ({ engine }) => {
        engine.selectAll();
        engine.duplicateSelection();
      },
      6,
    ],
    [
      'duplicating only the arrow',
      ({ engine }) => {
        engine.select(['elbow']);
        engine.duplicateSelection();
      },
      4,
    ],
    [
      'copying and pasting',
      ({ engine }) => {
        engine.selectAll();
        const copied = serializeElements(engine.selectedElements);
        expect(copied).not.toContain('corners');
        engine.paste(parseElements(copied) ?? []);
      },
      6,
    ],
    [
      'moving all of it',
      ({ drag, engine }) => {
        engine.selectAll();
        drag([150, 150], [180, 230], { ctrlKey: true });
      },
      3,
    ],
    [
      'moving the arrow',
      ({ drag, engine }) => {
        engine.select(['elbow']);
        drag([300, 170], [330, 400], { ctrlKey: true });
      },
      3,
    ],
    [
      'dragging an end',
      ({ drag, engine }) => {
        engine.select(['elbow']);
        drag([396, 190], [600, 500], { ctrlKey: true });
      },
      3,
    ],
    [
      'deleting a shape',
      ({ engine }) => {
        engine.select(['to']);
        engine.deleteSelection();
      },
      2,
    ],
    [
      'grouping, and moving the group',
      ({ drag, engine }) => {
        engine.selectAll();
        engine.arrange('group');
        drag([150, 150], [180, 230], { ctrlKey: true });
      },
      3,
    ],
    [
      'aligning',
      ({ engine }) => {
        engine.selectAll();
        engine.arrange('top');
      },
      3,
    ],
    [
      'opening a file',
      ({ engine }) => engine.importBoard([from, to, between], engine.store.getState().settings),
      6,
    ],
  ])('nothing that is worked out is saved after %s', (_, act, count) => {
    const parts = connected();
    act(parts);
    expect(parts.board.elements.size).toBe(count);
    parts.expectClean();
    // What is on the screen is the path of what is saved.
    const { elements } = parts.board;
    for (const element of elements.values())
      if (element.type === 'arrow') {
        const again = resolveArrow({ ...element }, (id) => elements.get(id));
        expect(parts.path(element.id)).toEqual(arrowPoints(again));
      }
  });

  test('its bend and its points stay when the shapes move', () => {
    const points = [at(250, 50)];
    const { board, drag, engine } = connected([from, to, { ...between, bend: 0.3, points }]);
    engine.select(['from', 'to']);
    drag([150, 150], [150, 250], { ctrlKey: true });
    expect(board.elements.get('to')).toMatchObject({ y: 240 });
    expect(board.elements.get('elbow')).toEqual({ ...between, bend: 0.3, points });
  });

  test('has handles only at its ends, and dragging one attaches it elsewhere', () => {
    const third = { ...square('third', 400), y: 400, z: 3 };
    const { board, drag, engine, path } = connected([
      from,
      to,
      third,
      { ...between, points: [at(250, 50)] },
    ]);
    engine.select(['elbow']);
    const camera = engine.store.getState().camera;
    const handles = selectionHandles(engine.selectedElements, camera).map(({ handle }) => handle);
    expect(handles).toEqual(['start', 'end']);
    // It starts from the end, and not from the point that does not count.
    drag([396, 190], [450, 450]);
    expect(board.elements.get('elbow')).toMatchObject({ endBinding: 'third', route: 'elbow' });
    expect(path().at(-1)).toEqual(at(450, 396));
  });

  test('a double click on its line opens its text', () => {
    const { engine, send } = connected();
    engine.select(['elbow']);
    send('dblclick', 300, 170);
    expect(engine.store.getState().editing?.id).toBe('elbow');
    engine.updateText('yes');
    engine.finishEditing();
    expect(engine.savedElements.get('elbow')).toEqual({ ...between, text: 'yes' });
  });

  test('is clicked and erased where its line is, and not between its ends', () => {
    const wide = { ...to, y: 400 };
    const { board, click, engine, selection } = connected([from, wide, between]);
    // A straight one would pass here.
    click(300, 300);
    expect(selection()).toEqual([]);
    click(320, 150);
    expect(selection()).toEqual(['elbow']);
    engine.setTool('eraser');
    click(320, 151);
    expect([...board.elements.keys()]).toEqual(['from', 'to']);
  });

  test('is drawn with the tool, and connects two shapes without a pointer', () => {
    const { drag, engine, last, path } = connected([from, to]);
    engine.setTool('arrow');
    engine.setStyle({ route: 'elbow' });
    drag([150, 150], [450, 190]);
    expect(last()).toMatchObject({ route: 'elbow', startBinding: 'from', endBinding: 'to' });
    const drawn = path((last() as ArrowElement).id);
    expect(drawn).toEqual([at(204, 150), at(300, 150), at(300, 190), at(396, 190)]);
    engine.select(['from', 'to']);
    engine.setTool('arrow');
    engine.addInMiddle();
    expect(path((last() as ArrowElement).id)).toEqual(drawn);
  });

  test('when its shape is deleted, it still has right angles, and undo brings both back', () => {
    const { board, engine, path } = connected();
    const before = path();
    engine.select(['to']);
    engine.deleteSelection();
    expect(board.elements.get('elbow')).toMatchObject({ endBinding: null, end: before.at(-1) });
    engine.undo();
    expect(board.elements.get('elbow')).toEqual(between);
    expect(path()).toEqual(before);
  });
});
