import type { ArrowElement, CanvasElement } from '@canvasly/shared';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import * as Y from 'yjs';
import { z } from 'zod';
import { stubCanvas } from '../test-canvas.ts';
import { arrow, frame, rectangle, sticky, text } from '../test-elements.ts';
import { serializeBoard } from './board-file.ts';
import { worldToScreen } from './camera.ts';
import { cloneElements, parseElements, serializeElements } from './clipboard.ts';
import { BoardDocument } from './document.ts';
import { type FrameElement, frameName } from './elements.ts';
import { CanvasEngine } from './engine.ts';
import { contentOf, countContent, frameOf, frameUnder, nextFrameName } from './frames.ts';
import { selectionHandles } from './handles.ts';
import { LOOKS } from './looks.ts';
import { Scene } from './scene.ts';

const box = (id: string, x: number, y: number, more: object = {}) =>
  ({ ...rectangle, id, x, y, width: 40, height: 40, ...more }) as CanvasElement;
/** From (0, 0) to (400, 300), below everything else. */
const FRAME: FrameElement = { ...frame, z: -1 };
const inFrame = { frameId: 'frame' };
const link = (id: string, from: string | null, to: string | null, more: object = {}) =>
  ({ ...arrow, id, startBinding: from, endBinding: to, ...more }) as ArrowElement;

const getter = (elements: readonly CanvasElement[]) => (id: string) =>
  elements.find((element) => element.id === id);
const idsOf = (elements: Iterable<CanvasElement>) =>
  Array.from(elements, ({ id }) => id).sort((a, b) => a.localeCompare(b));

describe('who is in a frame', () => {
  const content = (...elements: CanvasElement[]) => {
    const board = new Scene([FRAME, ...elements]);
    const all = new Map([FRAME, ...elements].map((element) => [element.id, element]));
    const ids = idsOf(contentOf(FRAME, board));
    expect(countContent(FRAME, all)).toBe(ids.length);
    return ids;
  };

  test('an element that says so and touches the frame', () => {
    expect(content(box('in', 10, 10, inFrame), box('over', 10, 10))).toEqual(['in']);
    expect(content(box('edge', 380, 10, inFrame), box('away', 500, 10, inFrame))).toEqual(['edge']);
    expect(content(box('gone', 10, 10, { frameId: 'other' }))).toEqual([]);
    // Someone else can save the id of an element that is not a frame.
    expect(content(box('a', 10, 10), box('b', 10, 10, { frameId: 'a' }))).toEqual([]);
  });

  test('an attached arrow when all that it is attached to is in the same frame', () => {
    const elements = [box('a', 10, 10, inFrame), box('b', 90, 10, inFrame), box('out', 900, 10)];
    expect(content(...elements, link('between', 'a', 'b'))).toContain('between');
    expect(content(...elements, link('loose', 'a', null))).toContain('loose');
    expect(content(...elements, link('leaving', 'a', 'out', inFrame))).not.toContain('leaving');
    expect(content(...elements, link('alone', null, null, inFrame))).toContain('alone');
    expect(content(...elements, link('elsewhere', 'out', null, inFrame))).not.toContain(
      'elsewhere',
    );
  });

  test('a frame is never in one, whatever the board says', () => {
    const inner = { ...FRAME, id: 'inner', frameId: 'frame' } as unknown as FrameElement;
    expect(frameOf(inner, getter([FRAME, inner]))).toBeNull();
    const itself = { ...FRAME, frameId: 'frame' } as unknown as FrameElement;
    expect(frameOf(itself, getter([itself]))).toBeNull();
  });

  test('it goes into the one on top at its middle, and a background into none', () => {
    const top = { ...FRAME, id: 'top', z: 5, x: 200 };
    const at = (x: number, size = 20) => ({ minX: x, minY: 50, maxX: x + size, maxY: 50 + size });
    expect(frameUnder(at(10), [top, FRAME])?.id).toBe('frame');
    expect(frameUnder(at(300), [top, FRAME])?.id).toBe('top');
    expect(frameUnder(at(-15), [FRAME])).toBeNull();
    expect(frameUnder({ minX: -5, minY: -5, maxX: 405, maxY: 305 }, [FRAME])).toBeNull();
  });

  test('the first free number is the name of the next one', () => {
    const named = (name: string) => ({ ...FRAME, name });
    expect(nextFrameName([])).toBe('Frame 1');
    expect(nextFrameName([named('Frame 1'), named('Login'), named('Frame 3')])).toBe('Frame 2');
  });
});

/** One person with a board. Points are the ones of the board, whatever is in view. */
function open(doc: Y.Doc, elements: CanvasElement[] = []) {
  const root = document.createElement('div');
  const overlay = document.createElement('canvas');
  root.append(overlay);
  const board = new BoardDocument(elements, doc);
  const scene = document.createElement('canvas');
  const engine = new CanvasEngine(board, { root, scene, overlay }, { readOnly: false });
  onTestFinished(() => engine.destroy());
  const point = (type: string, x: number, y: number, init: PointerEventInit = {}) => {
    const screen = worldToScreen(engine.store.getState().camera, { x, y });
    // Ctrl leaves out snapping.
    const event = { clientX: screen.x, clientY: screen.y, ctrlKey: true, ...init };
    overlay.dispatchEvent(new PointerEvent(type, event));
  };
  type XY = [number, number];
  const drag = (from: XY, to: XY, init?: PointerEventInit) => {
    point('pointerdown', ...from, init);
    point('pointermove', ...to, init);
    point('pointerup', ...to, init);
  };
  const get = (id: string) => {
    const element = board.elements.get(id);
    if (!element) throw new Error(`There is no ${id}`);
    return element as CanvasElement & { x: number; y: number };
  };
  const at = (id: string) => [get(id).x, get(id).y];
  const content = (id = 'frame') => {
    const all = getter([...board.elements.values()]);
    return idsOf([...board.elements.values()].filter((each) => frameOf(each, all)?.id === id));
  };
  const selected = () => idsOf(engine.selectedElements);
  /** Runs it, and says how many steps there are to undo. */
  const steps = (run: () => void) => {
    let count = 0;
    const redoable = JSON.stringify(doc.getMap('elements').toJSON());
    run();
    const after = JSON.stringify(doc.getMap('elements').toJSON());
    while (JSON.stringify(doc.getMap('elements').toJSON()) !== redoable && board.canUndo) {
      engine.undo();
      count++;
    }
    for (let step = 0; step < count; step++) engine.redo();
    expect(sorted(JSON.parse(JSON.stringify(doc.getMap('elements').toJSON())))).toEqual(
      sorted(JSON.parse(after)),
    );
    return count;
  };
  return { at, board, content, doc, drag, engine, get, overlay, point, selected, steps };
}
const sorted = (all: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(all).sort(([a], [b]) => a.localeCompare(b)));

function setup(elements: CanvasElement[]) {
  const context = stubCanvas({ width: 800, height: 600 });
  return { context, ...open(new Y.Doc(), elements) };
}

/** On the border, where nothing else is. */
const GRIP: [number, number] = [400, 200];
const by = ([x, y]: [number, number], dx: number, dy = 0): [number, number] => [x + dx, y + dy];

describe('drawing a frame', () => {
  test('takes in what is under it, in one step, and is selected', () => {
    const { board, content, drag, engine, selected, steps } = setup([
      box('in', 100, 100),
      box('half', 190, 100),
      box('out', 260, 100),
      box('locked', 120, 150, { locked: true }),
    ]);
    engine.setTool('frame');
    expect(steps(() => drag([50, 50], [220, 250]))).toBe(1);
    const [drawn] = [...board.elements.values()].filter(({ type }) => type === 'frame');
    expect(drawn).toMatchObject({ name: 'Frame 1', x: 50, y: 50, width: 170, height: 200 });
    expect(drawn).not.toHaveProperty('fill');
    expect(content(drawn?.id)).toEqual(['half', 'in']);
    expect(engine.store.getState().tool).toBe('select');
    expect(board.elements.get('locked')).not.toHaveProperty('frameId');
    engine.undo();
    expect(selected()).toEqual([]);
    expect(board.elements.get('in')).not.toHaveProperty('frameId');
  });

  test('a click gives a usual size, and so does the keyboard, with the next name', () => {
    const { board, content, drag, engine, selected } = setup([box('a', 0, 0)]);
    engine.setTool('frame');
    drag([20, 20], [20, 20]);
    engine.setTool('frame');
    engine.addInMiddle();
    const frames = [...board.elements.values()].filter(({ type }) => type === 'frame');
    expect(frames).toMatchObject([
      { name: 'Frame 1', width: 480, height: 320 },
      { name: 'Frame 2', width: 480, height: 320 },
    ]);
    expect(selected()).toEqual([frames[1]?.id]);
    expect(content(frames[0]?.id).length + content(frames[1]?.id).length).toBe(1);
  });

  test('the one on top keeps what is under both', () => {
    const { content, drag, engine } = setup([{ ...FRAME, z: 9 }, box('a', 300, 100, inFrame)]);
    engine.setTool('frame');
    drag([250, 50], [600, 250]);
    const { board } = { board: engine.savedElements };
    const drawn = [...board.values()].find(({ id, type }) => type === 'frame' && id !== 'frame');
    // The new one is on top of all.
    expect(content(drawn?.id)).toEqual(['a']);
  });
});

describe('what is drawn over a frame', () => {
  test.each(['rectangle', 'freehand', 'arrow', 'line'] as const)('a %s is in it', (tool) => {
    const { content, drag, engine, steps } = setup([FRAME]);
    engine.setTool(tool);
    expect(steps(() => drag([100, 100], [200, 180]))).toBe(1);
    expect(content()).toHaveLength(1);
  });

  test('also a note and a text, together with what is typed', () => {
    const { content, drag, engine, steps } = setup([FRAME]);
    for (const tool of ['sticky', 'text'] as const) {
      engine.setTool(tool);
      const count = steps(() => {
        drag([200, 150], [200, 150]);
        engine.updateText('Hi');
        engine.finishEditing();
      });
      expect(count).toBe(1);
    }
    expect(content()).toHaveLength(2);
  });

  test('from the keyboard it goes in the middle of the frame, and not beside it', () => {
    const { content, engine } = setup([FRAME]);
    engine.setTool('rectangle');
    engine.addInMiddle();
    engine.setTool('arrow');
    engine.addInMiddle();
    expect(content()).toHaveLength(2);
  });

  test('an arrow that is attached says nothing by itself', () => {
    const { board, content, engine } = setup([
      FRAME,
      box('a', 50, 100, inFrame),
      box('b', 250, 100, inFrame),
    ]);
    engine.select(['a', 'b']);
    engine.setTool('arrow');
    engine.addInMiddle();
    const drawn = [...board.elements.values()].at(-1);
    expect(drawn).toMatchObject({ type: 'arrow', startBinding: 'a', endBinding: 'b' });
    expect(drawn).not.toHaveProperty('frameId');
    expect(content()).toHaveLength(3);
  });

  test('an arrow drawn between two elements attaches to them, and not to the frame', () => {
    const { board, drag, engine } = setup([
      FRAME,
      box('a', 50, 100, inFrame),
      box('b', 250, 100, inFrame),
    ]);
    engine.setTool('arrow');
    drag([70, 120], [270, 120], { ctrlKey: false });
    expect([...board.elements.values()].at(-1)).toMatchObject({
      startBinding: 'a',
      endBinding: 'b',
    });
    engine.setTool('arrow');
    drag([10, 200], [200, 280], { ctrlKey: false });
    expect([...board.elements.values()].at(-1)).toMatchObject({
      startBinding: null,
      endBinding: null,
      frameId: 'frame',
    });
  });
});

const CONTENT = [
  FRAME,
  box('a', 50, 100, inFrame),
  box('b', 250, 100, { ...inFrame, z: 1 }),
  box('out', 600, 100),
  link('between', 'a', 'b', { points: [{ x: 150, y: 40 }] }),
  link('loose', 'b', null, { end: { x: 330, y: 200 } }),
  link('leaving', 'a', 'out', { points: [{ x: 500, y: 250 }] }),
];

describe('moving a frame', () => {
  test('takes its content along, in one step', () => {
    const { at, board, drag, get, selected, steps } = setup(CONTENT);
    const before = new Map(board.elements);
    expect(steps(() => drag(GRIP, by(GRIP, 30, 20)))).toBe(1);
    expect(selected()).toEqual(['frame']);
    expect([at('frame'), at('a'), at('b'), at('out')]).toEqual([
      [30, 20],
      [80, 120],
      [280, 120],
      [600, 100],
    ]);
    expect(get('between')).toMatchObject({ startBinding: 'a', points: [{ x: 180, y: 60 }] });
    expect(get('loose')).toMatchObject({ startBinding: 'b', end: { x: 360, y: 220 } });
    // It stays attached to both, and what is outside does not move.
    expect(get('leaving')).toEqual(before.get('leaving'));
  });

  test('also with the arrow keys, by aligning and when the content is selected too', () => {
    for (const run of [
      ({ engine }: ReturnType<typeof setup>) => {
        engine.select(['frame']);
        engine.nudge({ x: 1, y: 0 });
        engine.finishNudge();
      },
      ({ engine }: ReturnType<typeof setup>) => {
        engine.select(['frame', 'out']);
        engine.arrange('right');
      },
      ({ drag, engine }: ReturnType<typeof setup>) => {
        engine.select(['frame', 'a', 'between']);
        drag(GRIP, by(GRIP, 30));
      },
    ]) {
      const person = setup(CONTENT);
      const { at, get, steps } = person;
      expect(steps(() => run(person))).toBe(1);
      const [x = 0] = at('frame');
      expect(x).toBeGreaterThan(0);
      expect([at('a'), at('b')]).toEqual([
        [50 + x, 100],
        [250 + x, 100],
      ]);
      expect(get('between')).toMatchObject({ points: [{ x: 150 + x, y: 40 }] });
      expect(get('loose')).toMatchObject({ end: { x: 330 + x, y: 200 } });
    }
  });

  test('does not take in what it passes over, and leaves out what it finds again', () => {
    const { content, drag, get } = setup([
      ...CONTENT,
      // Someone moved it out with an old version.
      box('stale', 700, 100, inFrame),
    ]);
    expect(content()).not.toContain('stale');
    drag(GRIP, by(GRIP, 500));
    expect(content()).toEqual(['a', 'b', 'between', 'loose']);
    expect(get('out')).not.toHaveProperty('frameId');
    expect(get('stale').frameId).toBeNull();
  });

  test('takes a group that was put in it whole, also the part that does not touch it', () => {
    const one = { groupId: 'one', ...inFrame };
    const far = [box('near', 340, 200, one), box('far', 420, 200, one)];
    const elements = [...CONTENT, ...far, link('group', 'near', 'far')];
    const board = new Scene(elements);
    const all = new Map(elements.map((element) => [element.id, element]));
    expect(idsOf(contentOf(FRAME, board))).toEqual(
      ['a', 'b', 'between', 'loose', 'near', 'far', 'group'].sort((a, b) => a.localeCompare(b)),
    );
    expect(countContent(FRAME, all)).toBe(7);

    for (const run of [
      ({ drag }: ReturnType<typeof setup>) => drag(GRIP, by(GRIP, 30, 0)),
      ({ engine }: ReturnType<typeof setup>) => {
        engine.select(['frame', 'near', 'out']);
        engine.arrange('right');
      },
    ]) {
      const one = setup(elements);
      const before = ['frame', 'near', 'far'].map((id) => one.at(id)[0] as number);
      expect(one.steps(() => run(one))).toBe(1);
      const after = ['frame', 'near', 'far'].map((id) => one.at(id)[0] as number);
      const moved = after.map((x, index) => x - (before[index] as number));
      expect(moved[0]).toBeGreaterThan(0);
      expect(moved).toEqual([moved[0], moved[0], moved[0]]);
    }

    const alone = setup(elements);
    alone.engine.select(['frame']);
    expect(idsOf(alone.engine.selectionWithContent)).toContain('far');
    alone.engine.cutSelection();
    expect(alone.board.elements.has('far')).toBe(false);
  });

  test('grouping something in it with something outside puts the group in or out as one', () => {
    const grouped = (outX: number) => {
      const board = setup([FRAME, box('a', 300, 100, inFrame), box('out', outX, 100)]);
      board.engine.select(['a', 'out']);
      expect(board.steps(() => board.engine.arrange('group'))).toBe(1);
      const frameIds = ['a', 'out'].map((id) => board.get(id).frameId ?? null);
      board.drag(GRIP, by(GRIP, -30, 0));
      return [frameIds, board.at('a')[0], board.at('out')[0]];
    };
    expect(grouped(440)).toEqual([['frame', 'frame'], 270, 410]);
    expect(grouped(900)).toEqual([[null, null], 300, 900]);

    // Nothing was asked of two elements that the frame only passed over.
    const { engine, get } = setup([FRAME, box('a', 100, 100), box('b', 200, 100)]);
    engine.select(['a', 'b']);
    engine.arrange('group');
    expect(get('a')).not.toHaveProperty('frameId');
  });

  test('a locked element stays, and a locked frame does not move', () => {
    const locked = setup([FRAME, box('a', 50, 100, { ...inFrame, locked: true })]);
    locked.drag(GRIP, by(GRIP, 30));
    expect([locked.at('frame'), locked.at('a')]).toEqual([
      [30, 0],
      [50, 100],
    ]);
    const { at, board, drag, engine } = setup([
      { ...FRAME, locked: true },
      box('a', 50, 100, inFrame),
    ]);
    drag(GRIP, by(GRIP, 30));
    engine.select(['frame']);
    engine.nudge({ x: 1, y: 0 });
    engine.finishNudge();
    engine.deleteSelection();
    expect(board.canUndo).toBe(false);
    // But others can go in and out.
    drag([70, 120], [500, 120]);
    expect(at('a')).toEqual([480, 100]);
    expect(board.elements.get('a')?.frameId).toBeNull();
  });

  test('Escape puts all of it back', () => {
    const { at, board, engine, point } = setup(CONTENT);
    point('pointerdown', ...GRIP);
    point('pointermove', ...by(GRIP, 30));
    engine.cancel();
    expect(at('a')).toEqual([50, 100]);
    expect(board.canUndo).toBe(false);
    expect(engine.elementOnScreen('a')).toMatchObject({ x: 50 });
  });

  test('another frame inside it stays where it is', () => {
    const { at, drag } = setup([FRAME, { ...FRAME, id: 'inner', x: 100, y: 100, width: 50 }]);
    drag(GRIP, by(GRIP, 30));
    expect(at('inner')).toEqual([100, 100]);
  });
});

describe('going in and out', () => {
  test('by its middle, in the step of the move', () => {
    const { content, drag, engine, get, steps } = setup([FRAME, box('a', 600, 100)]);
    expect(steps(() => drag([620, 120], [410, 120]))).toBe(1);
    expect(content()).toEqual([]);
    expect(steps(() => drag([410, 120], [390, 120]))).toBe(1);
    expect(content()).toEqual(['a']);
    drag([390, 120], [410, 120]);
    expect(get('a').frameId).toBeNull();
    engine.undo();
    expect(content()).toEqual(['a']);
  });

  test('the frame is outlined on the way', async () => {
    const { context, drag, point } = setup([FRAME, box('a', 600, 100)]);
    const outlined = () => context.rect.mock.calls.some(([, , width]) => width === 400);
    const frameOfScreen = () => new Promise((resolve) => requestAnimationFrame(resolve));
    drag([620, 120], [625, 120]);
    await frameOfScreen();
    point('pointerdown', 625, 120);
    point('pointermove', 600, 120);
    await frameOfScreen();
    context.rect.mockClear();
    // The scene draws a frame too, so only the layer on top is looked at.
    const strokes = context.stroke.mock.calls.length;
    point('pointermove', 200, 120);
    await frameOfScreen();
    expect(context.stroke.mock.calls.length).toBeGreaterThan(strokes);
    expect(outlined()).toBe(true);
    point('pointerup', 200, 120);
  });

  test('a group as one, by its own middle', () => {
    const one = { groupId: 'one' };
    const { content, drag, get, steps } = setup([
      FRAME,
      box('a', 600, 100, one),
      box('b', 700, 100, one),
    ]);
    expect(steps(() => drag([620, 120], [340, 120]))).toBe(1);
    // The middle of the group is at 390. "b" does not touch the frame.
    expect(content()).toEqual(['a']);
    expect([get('a').frameId, get('b').frameId]).toEqual(['frame', 'frame']);
    drag([340, 120], [360, 120]);
    expect([get('a').frameId, get('b').frameId]).toEqual([null, null]);
  });

  test('by resizing, turning, nudging and aligning', () => {
    const { content, drag, engine } = setup([FRAME, box('a', 370, 100, inFrame), box('b', 370, 0)]);
    engine.select(['a']);
    drag([410, 140], [470, 140]);
    expect(content()).toEqual([]);
    engine.undo();
    expect(content()).toEqual(['a']);
    for (let press = 0; press < 5; press++) engine.nudge({ x: 5, y: 0 });
    engine.finishNudge();
    expect(content()).toEqual([]);
    engine.select(['a', 'b']);
    engine.arrange('left');
    // The other one was in place, so nobody moved it.
    expect(content()).toEqual(['a']);
  });

  test('by turning around something else', () => {
    const { content, drag, engine } = setup([
      FRAME,
      box('a', 330, 130, inFrame),
      box('b', 530, 130),
    ]);
    engine.select(['a', 'b']);
    // They change places, because the handle goes from above to below.
    const { x, y } = selectionHandles(engine.selectedElements, engine.store.getState().camera).find(
      ({ handle }) => handle === 'rotate',
    )?.screen ?? { x: 0, y: 0 };
    const { camera } = engine.store.getState();
    drag([x + camera.x, y + camera.y], [450, 600]);
    expect(content()).toEqual(['b']);
  });

  test('a locked element does not', () => {
    const { board, drag } = setup([
      { ...FRAME, x: 1_000 },
      box('a', 50, 100, { locked: true, frameId: null }),
    ]);
    drag([1_400, 200], [400, 200]);
    expect(board.elements.get('a')?.frameId).toBeNull();
  });
});

describe('the frame itself', () => {
  test('resizing changes only it, and who is in it', () => {
    const { at, content, drag, engine, steps } = setup(CONTENT);
    engine.select(['frame']);
    expect(steps(() => drag([400, 300], [200, 280]))).toBe(1);
    expect([at('a'), at('b')]).toEqual([
      [50, 100],
      [250, 100],
    ]);
    expect(content()).toEqual(['a']);
    drag([200, 280], [700, 300]);
    expect(content()).toEqual(['a', 'b', 'between', 'leaving', 'loose', 'out']);
  });

  test('has no handle to turn it, also with others', () => {
    const camera = { x: 0, y: 0, zoom: 1 };
    const handles = (elements: CanvasElement[]) =>
      selectionHandles(elements, camera).map(({ handle }) => handle);
    expect(handles([FRAME])).not.toContain('rotate');
    expect(handles([FRAME, box('a', 0, 0)])).not.toContain('rotate');
    expect(handles([box('a', 0, 0)])).toContain('rotate');
  });

  test('only its border and its name can be clicked', () => {
    const { drag, engine, selected } = setup([FRAME, box('a', 100, 100, inFrame)]);
    drag([200, 200], [200, 200]);
    expect(selected()).toEqual([]);
    drag([120, 120], [120, 120]);
    expect(selected()).toEqual(['a']);
    drag([5, -10], [5, -10]);
    expect(selected()).toEqual(['frame']);
    drag([400, 100], [400, 100]);
    expect(selected()).toEqual(['frame']);
    engine.select([]);
    drag([80, 80], [180, 180]);
    expect(selected()).toEqual(['a']);
  });

  test('deleting it leaves its content, and undo brings back both', () => {
    const { board, content, engine, steps } = setup(CONTENT);
    engine.select(['frame']);
    expect(steps(() => engine.deleteSelection())).toBe(1);
    expect(board.elements.size).toBe(CONTENT.length - 1);
    engine.undo();
    expect(content()).toEqual(['a', 'b', 'between', 'loose']);
  });

  test('erasing takes only the frame, and selecting all and deleting takes everything', () => {
    const { board, drag, engine } = setup([FRAME, box('a', 100, 100, inFrame)]);
    engine.setTool('eraser');
    drag([410, 200], [390, 200]);
    expect([...board.elements.keys()]).toEqual(['a']);
    engine.undo();
    engine.setTool('select');
    engine.selectAll();
    engine.deleteSelection();
    expect(board.elements.size).toBe(0);
  });

  test('is never part of a group', () => {
    const { board, engine } = setup([FRAME, box('a', 100, 100), box('b', 200, 100)]);
    engine.select(['frame', 'a', 'b']);
    engine.arrange('group');
    const [a, b] = ['a', 'b'].map((id) => board.elements.get(id)?.groupId);
    expect(a).toBeTruthy();
    expect(a).toBe(b);
    expect(board.elements.get('frame')).not.toHaveProperty('groupId');
    engine.undo();
    engine.select(['frame', 'a']);
    engine.arrange('group');
    expect(board.canUndo).toBe(false);
  });

  test('its name opens with Enter or two clicks, and an empty one deletes nothing', () => {
    const { board, drag, engine, get, steps } = setup([FRAME]);
    const rename = (name: string) => {
      engine.updateText(name);
      engine.finishEditing();
      return frameName(get('frame') as FrameElement);
    };
    engine.select(['frame']);
    engine.editSelection();
    expect(steps(() => rename('  Sign\nup '))).toBe(1);
    expect(get('frame')).toMatchObject({ name: 'Sign up', width: 400, height: 300 });
    engine.editSelection();
    expect(rename('')).toBe('Frame');
    expect(board.elements.has('frame')).toBe(true);
    drag([5, -10], [5, -10]);
    drag([5, -10], [5, -10]);
    expect(engine.store.getState().editing?.id ?? 'frame').toBe('frame');
  });
});

describe('copies', () => {
  test('a frame is duplicated with its content, still grouped and attached', () => {
    const one = { groupId: 'one' };
    const { board, content, engine, selected, steps } = setup([
      FRAME,
      box('a', 50, 100, { ...inFrame, ...one }),
      box('b', 250, 100, { ...inFrame, ...one }),
      link('between', 'a', 'b'),
    ]);
    engine.select(['frame']);
    engine.duplicateSelection();
    expect(board.elements.size).toBe(8);
    expect(selected()).toHaveLength(4);
    // And as one step.
    expect(steps(() => engine.undo())).toBe(0);
    engine.redo();
    const copy = [...board.elements.values()].filter(({ type }) => type === 'frame').at(-1);
    expect(copy?.id).not.toBe('frame');
    expect(content()).toEqual(['a', 'b', 'between']);
    const copied = content(copy?.id).map((id) => board.elements.get(id) as CanvasElement);
    expect(copied).toHaveLength(3);
    const boxes = copied.filter(({ type }) => type === 'rectangle');
    expect(boxes[0]?.groupId).toBeTruthy();
    expect(boxes[0]?.groupId).not.toBe('one');
    expect(boxes[0]?.groupId).toBe(boxes[1]?.groupId);
    const between = copied.find(({ type }) => type === 'arrow') as ArrowElement;
    expect(idsOf(boxes)).toEqual([between.startBinding, between.endBinding].sort());
  });

  test('of only an element, it goes in by its place', () => {
    const { board, content, engine } = setup([
      FRAME,
      box('a', 100, 100, inFrame),
      box('b', 370, 100, inFrame),
    ]);
    engine.select(['a']);
    engine.duplicateSelection();
    expect(content()).toHaveLength(3);
    engine.select(['b']);
    engine.duplicateSelection();
    expect([...board.elements.values()].at(-1)).not.toHaveProperty('frameId');
  });

  test('the clipboard never has a frame that is not in it', () => {
    const a = box('a', 100, 100, inFrame);
    const alone = parseElements(serializeElements([a])) ?? [];
    expect(alone).toHaveLength(1);
    expect(alone[0]).not.toHaveProperty('frameId');
    expect(parseElements(serializeElements([FRAME, a]))?.[1]).toMatchObject(inFrame);
    // Whatever another program put there.
    expect(cloneElements([a], { x: 0, y: 0 }, 0)[0]).not.toHaveProperty('frameId');
  });

  test('cutting a frame takes its content, and pasting brings all of it back', () => {
    const { board, content, engine, steps } = setup([
      ...CONTENT,
      box('locked', 100, 200, { ...inFrame, locked: true }),
    ]);
    engine.select(['frame']);
    const copied = serializeElements(engine.selectionWithContent);
    expect(steps(() => engine.cutSelection())).toBe(1);
    expect([...board.elements.keys()].sort()).toEqual(['leaving', 'locked', 'out']);
    expect(steps(() => engine.paste(parseElements(copied) ?? []))).toBe(1);
    const pasted = [...board.elements.values()].find(({ type }) => type === 'frame');
    expect(content(pasted?.id)).toHaveLength(5);
  });
});

test('opening a board, and what others change, write nothing', () => {
  stubCanvas({ width: 800, height: 600 });
  const [mine, theirs] = [new Y.Doc(), new Y.Doc()];
  const odd = { ...FRAME, id: 'odd', frameId: 'frame', groupId: 'one' };
  const other = open(theirs, [
    ...CONTENT,
    box('stale', 900, 0, inFrame),
    box('over', 60, 10),
    odd as unknown as CanvasElement,
  ]);
  let written = 0;
  mine.on('update', (_: Uint8Array, origin: unknown) => {
    if (origin !== 'net') written++;
  });
  const sync = () => Y.applyUpdate(mine, Y.encodeStateAsUpdate(theirs), 'net');
  sync();
  const { content, engine } = open(mine);
  expect(content()).toEqual(['a', 'b', 'between', 'loose']);
  other.drag(GRIP, by(GRIP, 40));
  other.engine.select(['frame']);
  other.engine.deleteSelection();
  sync();
  other.engine.undo();
  sync();
  engine.zoomToFit();
  engine.select(['frame', 'odd']);
  expect(engine.selectedElements).toHaveLength(2);
  expect(written).toBe(0);
});

const BOTH_ORDERS = [
  { who: 'wins', ids: [20, 10] },
  { who: 'loses', ids: [10, 20] },
] as const;

describe.each(BOTH_ORDERS)('two people at the same time, and Ana $who', ({ ids }) => {
  function meeting(elements: CanvasElement[] = CONTENT) {
    stubCanvas({ width: 800, height: 600 });
    const start = new Y.Doc();
    new BoardDocument(elements, start);
    const [ana, bruno] = ids.map((id) => {
      const doc = new Y.Doc();
      doc.clientID = id;
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(start));
      return open(doc);
    }) as [ReturnType<typeof open>, ReturnType<typeof open>];
    const sync = () => {
      for (let round = 0; round < 2; round++) {
        Y.applyUpdate(bruno.doc, Y.encodeStateAsUpdate(ana.doc), 'net');
        Y.applyUpdate(ana.doc, Y.encodeStateAsUpdate(bruno.doc), 'net');
      }
    };
    const ends = (size = elements.length) => {
      sync();
      expect(ana.board.elements).toEqual(bruno.board.elements);
      expect(ana.board.elements.size).toBe(size);
      return ana;
    };
    /** Undoing everything, from either side first, brings the board back. */
    const undoAll = () => {
      for (const person of [ana, bruno]) {
        person.engine.undo();
        sync();
      }
      return ends();
    };
    return { ana, bruno, ends, sync, undoAll };
  }
  type Person = ReturnType<typeof open>;
  const hold = ({ point }: Person, from: [number, number], to: [number, number]) => {
    point('pointerdown', ...from);
    point('pointermove', ...to);
  };
  const drop = ({ point }: Person, to: [number, number]) => point('pointerup', ...to);
  const A: [number, number] = [70, 120];

  test('one moves the frame while the other moves something in it, which is dropped first', () => {
    const { ana, bruno, ends, sync, undoAll } = meeting();
    hold(ana, GRIP, by(GRIP, 30));
    bruno.drag(A, by(A, 0, 60));
    sync();
    drop(ana, by(GRIP, 30));
    const { at, content } = ends();
    expect([at('frame'), at('a'), at('b')]).toEqual([
      [30, 0],
      [80, 160],
      [280, 100],
    ]);
    expect(content()).toContain('a');
    const undone = undoAll();
    expect([undone.at('frame'), undone.at('b')]).toEqual([
      [0, 0],
      [250, 100],
    ]);
  });

  test('and taken out, it stays out and does not move', () => {
    const { ana, bruno, ends, sync, undoAll } = meeting();
    hold(ana, GRIP, by(GRIP, 30));
    bruno.drag(A, by(A, 0, 300));
    sync();
    drop(ana, by(GRIP, 30));
    const { at, content } = ends();
    expect(at('a')).toEqual([50, 400]);
    expect(content()).not.toContain('a');
    undoAll();
  });

  test('the frame is dropped first, and the element stays under the pointer', () => {
    for (const [to, isIn] of [
      [by(A, 10), false],
      [by(A, 200), true],
    ] as const) {
      const { ana, bruno, ends, sync, undoAll } = meeting();
      hold(bruno, A, to);
      ana.drag(GRIP, by(GRIP, 150));
      sync();
      drop(bruno, to);
      const { at, content } = ends();
      expect(at('a')).toEqual([to[0] - 20, 100]);
      expect(content().includes('a')).toBe(isIn);
      undoAll();
    }
  });

  test('without a connection the board stays whole', () => {
    const { ana, bruno, ends } = meeting();
    ana.drag(GRIP, by(GRIP, 30));
    bruno.drag(A, by(A, 0, 60));
    ends();
    for (const person of [ana, bruno]) person.engine.undo();
    ends();
    for (const person of [ana, bruno]) person.engine.redo();
    ends();
  });

  test('one deletes the frame while the other drags into it, moves it, renames it or draws', () => {
    for (const during of ['drag', 'move', 'rename', 'draw'] as const)
      for (const isLate of [false, true]) {
        const { ana, bruno, sync } = meeting();
        const start = () => {
          if (during === 'drag') hold(bruno, [620, 120], [200, 220]);
          else if (during === 'move') hold(bruno, GRIP, by(GRIP, 30));
          else if (during === 'draw') {
            bruno.engine.setTool('rectangle');
            hold(bruno, [100, 200], [150, 240]);
          } else {
            bruno.engine.select(['frame']);
            bruno.engine.editSelection();
            bruno.engine.updateText('New');
          }
        };
        const end = () => {
          if (during === 'drag') drop(bruno, [200, 220]);
          else if (during === 'move') drop(bruno, by(GRIP, 30));
          else if (during === 'draw') drop(bruno, [150, 240]);
          else bruno.engine.finishEditing();
        };
        start();
        ana.engine.select(['frame']);
        ana.engine.deleteSelection();
        // Late: Bruno ends before the deletion arrives.
        if (isLate) end();
        sync();
        if (!isLate) end();
        sync();
        expect(ana.board.elements).toEqual(bruno.board.elements);
        expect(ana.board.elements.has('frame')).toBe(false);
        for (const { id } of CONTENT) if (id !== 'frame') ana.get(id);
        expect(ana.board.elements.size).toBe(CONTENT.length - (during === 'draw' ? 0 : 1));
        expect(ana.content()).toEqual([]);
        if (during === 'move' && !isLate) expect(ana.at('a')).toEqual([50, 100]);
        ana.engine.undo();
        sync();
        expect(bruno.board.elements.has('frame')).toBe(true);
        expect(ana.board.elements).toEqual(bruno.board.elements);
      }
  });

  test('both put the same element in another frame, and one wins', () => {
    const second = { ...FRAME, id: 'second', x: 1_000 };
    const { ana, bruno, ends, undoAll } = meeting([FRAME, second, box('a', 600, 100)]);
    ana.drag([620, 120], [200, 120]);
    bruno.drag([620, 120], [1_200, 120]);
    const { content } = ends();
    expect(content().length + content('second').length).toBe(1);
    undoAll();
  });

  test('one locks something in the frame, or the frame, while the other moves it', () => {
    for (const id of ['a', 'frame']) {
      const { ana, bruno, ends, sync } = meeting();
      hold(ana, GRIP, by(GRIP, 30));
      bruno.engine.select([id]);
      bruno.engine.arrange('lock');
      sync();
      drop(ana, by(GRIP, 30));
      const { at } = ends();
      expect(at('a')).toEqual([50, 100]);
      expect(at('b')).toEqual([id === 'a' ? 280 : 250, 100]);
      expect(ana.engine.elementOnScreen('b')).toMatchObject({ x: at('b')[0] });
    }
  });

  test('one groups something in the frame with something outside', () => {
    const { ana, bruno, ends, sync, undoAll } = meeting();
    hold(ana, GRIP, by(GRIP, 30));
    bruno.engine.select(['a', 'out']);
    bruno.engine.arrange('group');
    sync();
    drop(ana, by(GRIP, 30));
    const { at } = ends();
    // The middle of the group is in the frame, so all of it goes along.
    expect([at('a'), at('out')]).toEqual([
      [80, 100],
      [630, 100],
    ]);
    undoAll();
  });

  test('both move the same frame, and each element keeps its place in it', () => {
    const { ana, bruno, ends, sync, undoAll } = meeting();
    hold(ana, GRIP, by(GRIP, 30));
    bruno.drag(GRIP, by(GRIP, 0, 100));
    sync();
    drop(ana, by(GRIP, 30));
    const { at } = ends();
    const [x = 0, y = 0] = at('frame');
    expect([x, y]).toEqual([30, 0]);
    expect(at('a')).toEqual([50 + x, 100 + y]);
    expect(at('b')).toEqual([250 + x, 100 + y]);
    undoAll();
  });

  test('one moves the frame while the other resizes it', () => {
    const { ana, bruno, ends, sync, undoAll } = meeting();
    hold(ana, GRIP, by(GRIP, 30));
    bruno.engine.select(['frame']);
    bruno.drag([400, 300], [200, 300]);
    sync();
    drop(ana, by(GRIP, 30));
    const { at, content, get } = ends();
    expect(get('frame')).toMatchObject({ x: 30, width: 200 });
    expect([at('a'), at('b')]).toEqual([
      [80, 100],
      [250, 100],
    ]);
    expect(content()).toEqual(['a']);
    undoAll();
  });

  test('one draws in the frame while the other moves it', () => {
    const { ana, bruno, ends, sync } = meeting([FRAME]);
    hold(ana, GRIP, by(GRIP, 30));
    bruno.engine.setTool('rectangle');
    bruno.drag([100, 100], [150, 150]);
    sync();
    drop(ana, by(GRIP, 30));
    const { board, content } = ends(2);
    expect(content()).toHaveLength(1);
    expect([...board.elements.values()].at(-1)).toMatchObject({ x: 130 });
  });
});

test('notes and texts in a frame move with it like any other', () => {
  const { at, drag } = setup([
    FRAME,
    { ...sticky, ...inFrame, x: 10, y: 10 },
    { ...text, ...inFrame, x: 10, y: 200 },
  ]);
  drag(GRIP, by(GRIP, 25));
  expect([at('sticky'), at('text')]).toEqual([
    [35, 10],
    [35, 200],
  ]);
});

/** Tabs that were open before this version, and never heard of frames. */
describe('a tab from before frames', () => {
  async function old() {
    vi.resetModules();
    vi.doMock('@canvasly/shared', async (original) => {
      const shared = await original<typeof import('@canvasly/shared')>();
      const schemas = shared.elementSchema.options.flatMap((schema) => {
        const { frameId: _, ...before } = schema.unwrap().shape as z.ZodRawShape;
        return 'name' in before ? [] : z.object(before);
      });
      return { ...shared, elementSchema: z.union(schemas) };
    });
    onTestFinished(() => {
      vi.doUnmock('@canvasly/shared');
      vi.resetModules();
    });
    return {
      ...(await import('./document.ts')),
      ...(await import('./board-file.ts')),
      ...(await import('./clipboard.ts')),
    };
  }

  test('does not show the frame, and does not take away what it does not know', async () => {
    const { BoardDocument: OldDocument } = await old();
    const doc = new Y.Doc();
    const { board, content } = (() => {
      stubCanvas({ width: 800, height: 600 });
      return open(doc, [FRAME, box('a', 50, 100, inFrame)]);
    })();
    const before = new OldDocument([], doc);
    expect([...before.elements.keys()]).toEqual(['a']);
    expect(before.elements.get('a')).not.toHaveProperty('frameId');
    const a = before.elements.get('a') as CanvasElement;
    before.change([{ ...a, x: 90 } as CanvasElement]);
    expect(content()).toEqual(['a']);
    before.change([box('new', 100, 100)]);
    before.change([{ ...a, x: 900 } as CanvasElement]);
    expect(board.elements.get('a')).toMatchObject({ x: 900, frameId: 'frame' });
    expect(content()).toEqual([]);
    before.change([], ['a']);
    before.undo();
    expect(board.elements.get('a')).toMatchObject({ x: 900, frameId: 'frame' });
    expect(board.elements.get('frame')).toEqual(FRAME);
  });

  test('reads a file without its frames and says so, and refuses a copied frame', async () => {
    const before = await old();
    const elements = [FRAME, box('a', 50, 100, inFrame)];
    const file = new Blob([serializeBoard(elements, LOOKS.studio.settings)]);
    const read = await before.readBoardFile(file);
    expect(read.leftOut).toBe(1);
    expect(idsOf(read.elements)).toEqual(['a']);
    expect(before.parseElements(serializeElements(elements))).toBeNull();
    expect(before.parseElements(serializeElements(elements.slice(1)))).toHaveLength(1);
  });
});
