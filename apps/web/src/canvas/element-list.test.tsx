import type { CanvasElement } from '@canvasly/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import { stubCanvas } from '../test-canvas.ts';
import { arrow, frame, rectangle, sticky } from '../test-elements.ts';
import { CanvasView } from './canvas-view.tsx';
import { BoardDocument } from './document.ts';
import type { CanvasEngine } from './engine.ts';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const note = (id: string, x: number, text = id): CanvasElement => ({ ...sticky, id, x, text });
const NOTES = [note('c', 400), note('a', 0), note('b', 200)];
const link: CanvasElement = {
  ...arrow,
  start: { x: 0, y: 400 },
  end: { x: 10, y: 400 },
  startBinding: 'a',
  endBinding: 'b',
};

function setup(elements: CanvasElement[] = NOTES, readOnly = false) {
  stubCanvas({ width: 800, height: 600 });
  const doc = new Y.Doc();
  const board = new BoardDocument(elements, doc);
  let engine: CanvasEngine | undefined;
  const { container } = render(
    <CanvasView document={board} readOnly={readOnly}>
      {(created) => {
        engine = created;
        return null;
      }}
    </CanvasView>,
  );
  if (!engine) throw new Error('No engine');
  const list = screen.getByRole('listbox');
  const key = (name: string, init: KeyboardEventInit = {}) =>
    fireEvent.keyDown(document.activeElement ?? document.body, { key: name, ...init });
  const press = (name: string, init: KeyboardEventInit = {}) => {
    key(name, init);
    fireEvent.keyUp(document.activeElement ?? document.body, { key: name, ...init });
  };
  const other = (change: (theirs: BoardDocument) => void) => {
    const theirs = new Y.Doc();
    Y.applyUpdate(theirs, Y.encodeStateAsUpdate(doc));
    change(new BoardDocument([], theirs));
    act(() => Y.applyUpdate(doc, Y.encodeStateAsUpdate(theirs), 'other'));
  };
  return {
    board,
    container,
    engine,
    key,
    list,
    other,
    press,
    enter: () => act(() => list.focus()),
    active: () =>
      document.getElementById(list.getAttribute('aria-activedescendant') ?? '')?.textContent,
    selected: () => screen.queryAllByRole('option', { selected: true }).map((o) => o.textContent),
    announced: () => screen.getByRole('status').textContent?.trim(),
    wait: (duration: number) => act(() => vi.advanceTimersByTime(duration)),
  };
}

test('says what each element is, in reading order', async () => {
  const { container } = setup([...NOTES, link, { ...rectangle, y: 200 }, note('empty', 600, ' ')]);
  expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
    'Sticky note “a”',
    // Where it is drawn, between the two, and not where it was before it was attached.
    'Arrow from sticky note “a” to sticky note “b”',
    'Sticky note “b”',
    'Sticky note “c”',
    'Sticky note, empty',
    'Rectangle',
  ]);
  vi.useRealTimers();
  const { violations } = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false } },
  });
  expect(violations).toEqual([]);
});

test('arrow keys select one, several in a row or several apart', () => {
  const { active, enter, press, selected } = setup();
  enter();
  expect(active()).toBe('Sticky note “a”');
  // Passing by with Tab changes nothing.
  expect(selected()).toEqual([]);
  press('ArrowDown');
  expect(selected()).toEqual(['Sticky note “b”']);
  press('ArrowDown', { shiftKey: true });
  expect(selected()).toEqual(['Sticky note “b”', 'Sticky note “c”']);
  press('Home');
  press('ArrowDown', { ctrlKey: true });
  press('ArrowDown', { ctrlKey: true });
  expect(active()).toBe('Sticky note “c”');
  press(' ');
  expect(selected()).toEqual(['Sticky note “a”', 'Sticky note “c”']);
});

test('Alt and the arrow keys move, and releasing Alt first does not change the option', () => {
  const { active, announced, board, enter, key, press } = setup();
  enter();
  key('ArrowDown', { altKey: true });
  key('ArrowDown', { altKey: true, shiftKey: true, repeat: true });
  key('ArrowDown', { repeat: true });
  expect(active()).toBe('Sticky note “a”');
  press('ArrowDown', { repeat: true });
  expect(board.elements.get('a')).toMatchObject({ x: 0, y: 25 });
  expect(announced()).toBe('Moved to 0 across, 25 down');
  press('z', { ctrlKey: true });
  expect(board.elements.get('a')).toMatchObject({ y: 0 });
  expect(announced()).toBe('Undone: 1 element changed');
});

test('deleting goes on to the next element, and the next Delete needs a selection', () => {
  const { active, announced, board, enter, press } = setup();
  enter();
  press('ArrowDown');
  press('Delete');
  expect(announced()).toBe('1 element deleted');
  expect(active()).toBe('Sticky note “c”');
  press('Delete');
  expect(board.elements.size).toBe(2);
});

test('Enter edits the text and Escape comes back to the list', () => {
  const { active, enter, list, press } = setup();
  enter();
  press('Enter');
  const field = screen.getByRole('textbox', { name: 'Note text' });
  expect(document.activeElement).toBe(field);
  fireEvent.change(field, { target: { value: 'New' } });
  press('Escape');
  expect(document.activeElement).toBe(list);
  expect(active()).toBe('Sticky note “New”');
});

test('a tool and Enter add an element, from the list and from the toolbar', () => {
  const { active, announced, board, enter, list, press } = setup([]);
  enter();
  press('r');
  expect(announced()).toBe('Rectangle: press Enter to add to the middle of the screen');
  press('Enter');
  expect(active()).toBe('Rectangle');
  expect(announced()).toBe('Rectangle added');

  const button = screen.getByRole('button', { name: 'Sticky note' });
  act(() => button.focus());
  fireEvent.click(button);
  press('Enter');
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Note text' }));
  press('Escape');
  expect(document.activeElement).toBe(list);
  expect(active()).toBe('Sticky note, empty');

  fireEvent.click(screen.getByRole('button', { name: 'Ellipse' }));
  fireEvent.click(screen.getByRole('button', { name: 'add to the middle (Enter)' }));
  expect(document.activeElement).toBe(list);
  expect(active()).toBe('Ellipse');
  expect(board.elements.size).toBe(3);
});

test('holding Enter adds one element and does not open its text', () => {
  const { board, enter, key } = setup([]);
  enter();
  key('t');
  key('Escape');
  key('r');
  key('Enter');
  for (let repeat = 0; repeat < 3; repeat++) key('Enter', { repeat: true });
  expect(board.elements.size).toBe(1);
});

test('arrow keys on the board move the selection, and on a button they do not', () => {
  const { board, engine, press } = setup();
  act(() => engine.select(['a']));
  press('ArrowRight', { shiftKey: true });
  expect(board.elements.get('a')).toMatchObject({ x: 20 });
  act(() => screen.getByRole('button', { name: 'Undo' }).focus());
  press('ArrowRight');
  expect(board.elements.get('a')).toMatchObject({ x: 20 });
});

test('a viewer goes through and selects, and changes nothing', () => {
  const { board, enter, press, selected } = setup(NOTES, true);
  const before = [...board.elements.values()];
  enter();
  press('ArrowDown');
  expect(selected()).toEqual(['Sticky note “b”']);
  press('ArrowRight', { altKey: true });
  press('Delete');
  press('Enter');
  expect(screen.queryByRole('textbox')).toBeNull();
  press('r');
  press('Enter');
  expect([...board.elements.values()]).toEqual(before);
  expect(screen.getByText(/^Arrow keys/).textContent).not.toMatch(/Alt|Enter/);
});

test('someone else: moves are silent, and what appears or goes is told once', () => {
  const { announced, other, wait } = setup();
  for (let x = 1; x <= 20; x++) {
    other((theirs) => theirs.change([note('b', 200 + x)]));
    wait(50);
  }
  wait(10_000);
  expect(announced()).toBe('');
  other((theirs) => theirs.change([note('d', 600), note('e', 800)]));
  other((theirs) => theirs.change([note('a', 0, 'new text')], ['c']));
  other((theirs) => theirs.change([], ['e']));
  expect(announced()).toBe('');
  wait(5_000);
  expect(announced()).toBe(
    '1 element added, 1 element changed, 1 element deleted, by someone else',
  );
});

test('someone else deletes the element with the focus: the list keeps it, on the next one', () => {
  const { active, enter, list, other, press, wait } = setup();
  enter();
  press('ArrowDown');
  other((theirs) => theirs.change([], ['b']));
  wait(250);
  expect(document.activeElement).toBe(list);
  expect(active()).toBe('Sticky note “c”');
});

test('a big board has a few options, with their place in the whole', () => {
  const many = Array.from({ length: 5_000 }, (_, index) => note(`n ${index}`, index * 200));
  const { active, enter, press } = setup(many);
  enter();
  press('End');
  expect(active()).toBe('Sticky note “n 4999”');
  press('PageUp');
  expect(active()).toBe('Sticky note “n 4989”');
  const options = screen.getAllByRole('option');
  expect(options).toHaveLength(21);
  expect(options[10]?.getAttribute('aria-posinset')).toBe('4990');
  expect(options[10]?.getAttribute('aria-setsize')).toBe('5000');
});

test('someone else deletes the note while its text is open: the focus goes back to the list', () => {
  const { active, enter, list, other, press } = setup();
  enter();
  press('Enter');
  expect(document.activeElement).toBeInstanceOf(HTMLTextAreaElement);
  other((theirs) => theirs.change([], ['a']));
  expect(document.activeElement).toBe(list);
  expect(active()).toBe('Sticky note “b”');
});

test('reaching the list does not move the camera, and going through it does', () => {
  const { active, engine, enter, press } = setup([note('left', 0), note('right', 5_000)]);
  act(() => engine.showView({ x: 5_050, y: 0, zoom: 1 }));
  const { camera } = engine.store.getState();
  enter();
  expect(active()).toBe('Sticky note “right”');
  expect(engine.store.getState().camera).toBe(camera);
  press('ArrowUp');
  expect(engine.store.getState().camera).not.toBe(camera);
});

test('adds with Enter where numbers are too large to move by a little', () => {
  const { board, engine, press } = setup([{ ...sticky, x: 1e18, y: 1e18 }]);
  act(() => engine.zoomToFit());
  press('r');
  press('Enter');
  expect(board.elements.size).toBe(2);
});

describe('groups and locks', () => {
  const grouped = NOTES.map((each) =>
    each.id === 'c' ? each : ({ ...each, groupId: 'one' } as CanvasElement),
  );

  test('going to one of a group selects all of it, and Space takes all of it out', () => {
    const { active, enter, press, selected } = setup(grouped);
    enter();
    press('End');
    press('ArrowUp');
    expect(active()).toBe('Sticky note “b”');
    expect(selected()).toEqual(['Sticky note “a”', 'Sticky note “b”']);
    press(' ');
    expect(selected()).toEqual([]);
    press(' ');
    expect(selected()).toEqual(['Sticky note “a”', 'Sticky note “b”']);
    expect(active()).toBe('Sticky note “b”');
  });

  test('Enter edits the text of the active one of a group', () => {
    const { active, board, enter, press } = setup(grouped);
    enter();
    press('End');
    press('ArrowUp');
    press('Enter');
    const field = screen.getByRole('textbox', { name: 'Note text' });
    fireEvent.change(field, { target: { value: 'New' } });
    press('Escape');
    expect(board.elements.get('b')).toMatchObject({ text: 'New', groupId: 'one' });
    expect(board.elements.get('a')).toMatchObject({ text: 'a' });
    expect(active()).toBe('Sticky note “New”');
  });

  test('a locked one says so, and the keys do not change it', () => {
    const locked = { ...note('a', 0), locked: true };
    const { active, board, enter, press, selected } = setup([locked, note('b', 200)]);
    enter();
    expect(active()).toBe('Sticky note “a”, locked');
    const told = () => screen.getByRole('status').textContent?.trim();
    press('Enter');
    expect(told()).toBe('Locked. Ctrl+Shift+L unlocks it');
    press(' ');
    press(' ');
    press('ArrowRight', { altKey: true });
    const first = screen.getByRole('status').textContent;
    expect(told()).toBe('Locked. Ctrl+Shift+L unlocks it');
    press('Delete');
    expect(told()).toBe('Locked. Ctrl+Shift+L unlocks it');
    // A screen reader only reads what changed.
    expect(screen.getByRole('status').textContent).not.toBe(first);
    expect(selected()).toEqual(['Sticky note “a”, locked']);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(board.elements.get('a')).toEqual(locked);
    press('L', { ctrlKey: true, shiftKey: true });
    expect(active()).toBe('Sticky note “a”');
    press('ArrowRight', { altKey: true });
    expect(board.elements.get('a')).toMatchObject({ x: 5 });
  });
});

describe('frames', () => {
  const inside = (id: string, x: number) =>
    ({ ...note(id, x), y: 20, z: 1, frameId: 'frame' }) as CanvasElement;
  const FRAMED = [inside('b', 200), inside('a', 0), frame, note('c', 900)];

  test('come before their content, with how much they have', () => {
    setup(FRAMED);
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Frame “Login”, 2 elements',
      'Sticky note “a”',
      'Sticky note “b”',
      'Sticky note “c”',
    ]);
  });

  test('Enter opens the name, and Enter again saves it and comes back', () => {
    const { active, announced, board, enter, press } = setup(FRAMED);
    enter();
    press('Home');
    press('Enter');
    const field = screen.getByRole('textbox', { name: 'Frame name' });
    fireEvent.change(field, { target: { value: 'Sign up' } });
    press('Enter');
    expect(board.elements.get('frame')).toMatchObject({ name: 'Sign up' });
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(active()).toBe('Frame “Sign up”, 2 elements');
    expect(announced()).toBe('Frame renamed to “Sign up”');
    press('Enter');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '' } });
    press('Escape');
    expect(active()).toBe('Frame “Frame”, 2 elements');
  });

  test('a screen reader hears about a move, which is only of the frame, and a deletion', () => {
    const { announced, enter, press } = setup(FRAMED);
    enter();
    press('Home');
    press('ArrowRight', { altKey: true });
    expect(announced()).toMatch(/^Moved to /);
    press('Delete');
    expect(announced()).toBe('Frame “Login” deleted');
  });
});
