import { describe, expect, test } from 'vitest';
import {
  type Command,
  type Event,
  IDLE,
  isEditing,
  isGesture,
  type Pointer,
  type State,
  type Target,
  type Tool,
  transition,
} from './machine.ts';

const at = (x: number, y = 0, keys: Partial<Pointer> = {}): Pointer => ({
  screen: { x, y },
  world: { x, y },
  shift: false,
  mod: false,
  ...keys,
});
const down = (target: Target, pointer = at(0), tool: Tool = 'select', pan = false): Event => ({
  type: 'down',
  pointer,
  tool,
  target,
  pan,
});
const move = (pointer: Pointer): Event => ({ type: 'move', pointer, path: [pointer.world] });
const up = (pointer: Pointer): Event => ({ type: 'up', pointer });

const nudge = (x: number, y = 0): Event => ({ type: 'nudge', delta: { x, y } });

const canvas: Target = { type: 'canvas' };
const element = (selected: boolean): Target => ({ type: 'element', id: 'a', selected });

function run(...events: Event[]): { state: State; commands: Command[] } {
  let state = IDLE;
  const commands: Command[] = [];
  for (const event of events) {
    const next = transition(state, event);
    state = next.state;
    commands.push(...next.commands);
  }
  return { state, commands };
}

describe('clicks', () => {
  const shift = at(0, 0, { shift: true });

  test.each<[string, Event, Command[]]>([
    ['an element selects it', down(element(false)), [{ type: 'select', id: 'a', additive: false }]],
    [
      'shift adds an element',
      down(element(false), shift),
      [{ type: 'select', id: 'a', additive: true }],
    ],
    [
      'shift removes a selected element',
      down(element(true), shift),
      [{ type: 'deselect', id: 'a' }],
    ],
    [
      'a selected element becomes the only one',
      down(element(true)),
      [{ type: 'select', id: 'a', additive: false }],
    ],
    ['the empty canvas clears the selection', down(canvas), [{ type: 'clearSelection' }]],
    ['shift on the canvas keeps the selection', down(canvas, shift), []],
  ])('%s', (_name, press, expected) => {
    // The pointer always shakes a little.
    expect(run(press, move(at(3)), up(at(3)))).toEqual({ state: IDLE, commands: expected });
  });
});

describe('drags', () => {
  test.each<[Target, State['type']]>([
    [canvas, 'marquee'],
    [element(true), 'moving'],
    [{ type: 'handle', handle: 'se' }, 'resizing'],
    [{ type: 'handle', handle: 'rotate' }, 'rotating'],
    [{ type: 'handle', handle: 'end' }, 'connecting'],
  ])('from %o starts %s after the threshold', (target, expected) => {
    expect(run(down(target), move(at(3))).state.type).toBe('pressing');
    expect(run(down(target), move(at(4))).state.type).toBe(expected);
  });

  test('one drag selects and moves an element', () => {
    const { state, commands } = run(down(element(false)), move(at(50)), up(at(60)));
    expect(state).toBe(IDLE);
    expect(commands).toEqual([
      { type: 'select', id: 'a', additive: false },
      { type: 'finishGesture', gesture: { type: 'moving', start: at(0), current: at(60) } },
    ]);
  });

  test('cancelling finishes nothing, and the late release is ignored', () => {
    const { state, commands } = run(
      down(element(true)),
      move(at(50)),
      { type: 'cancel' },
      move(at(70)),
      up(at(70)),
    );
    expect(state).toBe(IDLE);
    expect(commands).toEqual([]);
  });
});

test('panning reports the distance since the last event, and wins over the tool', () => {
  const { commands } = run(
    down(element(true), at(0), 'rectangle', true),
    move(at(10)),
    move(at(25)),
    up(at(25)),
  );
  expect(commands).toEqual([
    { type: 'pan', delta: { x: 10, y: 0 } },
    { type: 'pan', delta: { x: 15, y: 0 } },
  ]);
});

test('drawing tells a click from a drag, and only freehand collects a path', () => {
  expect(run(down(canvas, at(0), 'rectangle')).state).toMatchObject({ moved: false });
  const back = run(down(canvas, at(0), 'rectangle'), move(at(50)), move(at(1))).state;
  expect(back).toMatchObject({ type: 'drawing', moved: true, path: [{ x: 0, y: 0 }] });
  expect(run(down(canvas, at(0), 'freehand'), move(at(5)), move(at(9))).state).toMatchObject({
    path: [
      { x: 0, y: 0 },
      { x: 5, y: 0 },
      { x: 9, y: 0 },
    ],
  });
});

describe('arrow keys', () => {
  test('steps add up to one move, which ends when the key is released', () => {
    const { state, commands } = run(nudge(5), nudge(5), nudge(0, 20));
    expect(state).toMatchObject({ type: 'moving', current: { world: { x: 10, y: 20 } } });
    expect(commands).toEqual([]);
    const done = transition(state, { type: 'submit' });
    expect(done.state).toEqual(IDLE);
    expect(done.commands).toMatchObject([
      { type: 'finishGesture', gesture: { current: { world: { x: 10, y: 20 } } } },
    ]);
  });

  test('do nothing during a drag with the pointer', () => {
    const { state } = run(down(element(true)), move(at(50)));
    expect(transition(state, nudge(5)).state).toBe(state);
    expect(transition(state, { type: 'submit' }).state).toMatchObject({ type: 'moving' });
  });
});

describe('the eraser', () => {
  const press = down(element(false), at(0), 'eraser');

  test('starts at once, so a click erases, and selects nothing', () => {
    expect(run(press).state).toMatchObject({ type: 'erasing', path: [{ x: 0, y: 0 }] });
    expect(run(press, up(at(0))).commands).toMatchObject([
      { type: 'finishGesture', gesture: { type: 'erasing' } },
    ]);
  });

  test('keeps every point, also the one of the release', () => {
    const { commands } = run(press, move(at(50)), up(at(90)));
    expect(commands).toMatchObject([{ gesture: { path: [{ x: 0 }, { x: 50 }, { x: 90 }] } }]);
  });

  test('cancelling finishes nothing, and it does not win over panning', () => {
    expect(run(press, move(at(50)), { type: 'cancel' }, up(at(50))).commands).toEqual([]);
    expect(run(down(canvas, at(0), 'eraser', true)).state.type).toBe('panning');
  });
});

describe('the laser', () => {
  const press = down(element(false), at(0), 'laser');

  test('follows the pointer from the press to the release, and selects nothing', () => {
    const { state, commands } = run(press, move(at(50)), up(at(90)));
    expect(state).toBe(IDLE);
    expect(commands).toEqual([
      { type: 'point', path: [{ x: 0, y: 0 }], isNew: true },
      { type: 'point', path: [{ x: 50, y: 0 }], isNew: false },
      { type: 'point', path: [{ x: 90, y: 0 }], isNew: false },
    ]);
  });

  test('changes no element, and cancelling drops the trail', () => {
    const { state } = run(press);
    expect(isGesture(state)).toBe(false);
    expect(isEditing(state)).toBe(false);
    expect(run(press, { type: 'cancel' }).commands.at(-1)).toEqual({ type: 'dropTrail' });
    // One that was finished stays until it goes away.
    expect(run(press, up(at(0)), { type: 'cancel' }).commands.at(-1)?.type).toBe('point');
  });

  test('does not win over panning', () => {
    expect(run(down(canvas, at(0), 'laser', true)).state.type).toBe('panning');
  });
});

describe('two fingers', () => {
  const pinch: Event = { type: 'pinch' };

  test('nothing starts until all of the fingers are lifted', () => {
    const { state, commands } = run(
      pinch,
      down(element(false)),
      move(at(50)),
      up(at(50)),
      nudge(5),
      pinch,
    );
    expect(state).toEqual({ type: 'pinching' });
    expect(commands).toEqual([]);
    expect(isGesture(state)).toBe(false);
    expect(isEditing(state)).toBe(false);
    expect(run(pinch, { type: 'cancel' }).state).toBe(IDLE);
  });

  test('do not take over a gesture that was not cancelled', () => {
    expect(run(down(canvas), move(at(50)), pinch).state.type).toBe('marquee');
  });
});
