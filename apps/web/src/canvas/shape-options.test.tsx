import type { ArrowElement, CanvasElement } from '@canvasly/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { stubCanvas } from '../test-canvas.ts';
import { arrow, ellipse, rectangle, sticky, text } from '../test-elements.ts';
import { CanvasView } from './canvas-view.tsx';
import { BoardDocument } from './document.ts';

afterEach(cleanup);

function setup(...elements: CanvasElement[]) {
  Object.assign(stubCanvas({ width: 800, height: 600 }), { drawImage: vi.fn() });
  const board = new BoardDocument(elements);
  render(<CanvasView document={board} />);
  return board;
}

const press = (key: string, init = {}) =>
  act(() => fireEvent.keyDown(document.body, { key, ...init }));
const openPanel = () => fireEvent.click(screen.getByRole('button', { name: 'Style' }));
/** Selects everything and opens the panel. */
const start = () => {
  press('a', { ctrlKey: true });
  openPanel();
};
const group = (name: string) => within(screen.getByRole('group', { name }));
const choose = (name: string, option: string) =>
  fireEvent.click(group(name).getByRole('button', { name: option }));
const marked = (name: string) =>
  group(name)
    .queryAllByRole('button', { pressed: true })
    .map((button) => button.getAttribute('aria-label'));
const isTool = (name: string) =>
  group('Tools').getByRole('button', { name }).getAttribute('aria-pressed') === 'true';
const last = (board: BoardDocument) => [...board.elements.values()].at(-1);
/** What a screen reader says. The list waits a moment before it changes. */
const expectOption = async (name: string) =>
  expect(await screen.findByRole('option', { name })).toBeDefined();

test('D draws a diamond, with a style of its own', async () => {
  const board = setup();
  press('d');
  expect(isTool('Diamond')).toBe(true);
  openPanel();
  choose('Fill', 'Red');
  press('Enter');
  expect(last(board)).toMatchObject({ type: 'rectangle', shape: 'diamond', fill: '#fecaca' });
  await expectOption('Diamond');
  press('r');
  press('Enter');
  expect(last(board)).toMatchObject({ type: 'rectangle', fill: '#bfdbfe' });
  expect(last(board)).not.toHaveProperty('shape');
  // The one that was chosen for the last diamond.
  press('d');
  expect(marked('Fill')).toEqual(['Red']);
});

test('L draws a line, which connects two elements as an arrow does', async () => {
  const board = setup(rectangle, { ...sticky, x: 300 });
  press('a', { ctrlKey: true });
  press('l');
  expect(isTool('Line')).toBe(true);
  expect(screen.getByRole('button', { name: 'connect the two selected (Enter)' })).toBeDefined();
  press('Enter');
  const line = last(board);
  expect(line).toMatchObject({ type: 'arrow', startHead: 'none', endHead: 'none' });
  expect(line).toMatchObject({ startBinding: 'rectangle', endBinding: 'sticky' });
  await expectOption('Line from rectangle to sticky note “Hello”');
});

test('a head makes a line an arrow, in one step, and the tool still draws lines', async () => {
  const board = setup({ ...arrow, endHead: 'none' });
  start();
  expect(marked('End of the line')).toEqual(['No head']);
  choose('End of the line', 'Triangle');
  expect(board.elements.get('arrow')).toMatchObject({ endHead: 'triangle' });
  // It was not chosen.
  expect(board.elements.get('arrow')).not.toHaveProperty('startHead');
  await expectOption('Arrow');
  choose('Start of the line', 'Dot');
  expect(marked('Start of the line')).toEqual(['Dot']);
  act(() => board.undo());
  act(() => board.undo());
  expect(board.elements.get('arrow')).toMatchObject({ endHead: 'none' });
  press('l');
  press('Enter');
  expect(last(board)).toMatchObject({ startHead: 'none', endHead: 'none' });
});

test('an arrow from before shows the head it has, and is remembered with another', () => {
  const board = setup(arrow);
  start();
  expect(marked('Start of the line')).toEqual(['No head']);
  expect(marked('End of the line')).toEqual(['Arrow']);
  choose('End of the line', 'Bar');
  press('a');
  press('Enter');
  expect(last(board)).toMatchObject({ endHead: 'bar' });
});

test('before drawing, the heads choose between the tools for arrows and lines', () => {
  const board = setup();
  press('l');
  openPanel();
  choose('Line', 'Red');
  choose('Start of the line', 'Dot');
  expect(isTool('Arrow')).toBe(true);
  expect(marked('Line')).toEqual(['Red']);
  press('Enter');
  expect(last(board)).toMatchObject({ stroke: '#dc2626', startHead: 'dot', endHead: 'none' });
  press('a');
  choose('Start of the line', 'No head');
  expect(isTool('Line')).toBe(true);
});

test('everything can be see-through, and without a choice it is not', () => {
  const elements = [rectangle, sticky, text, arrow];
  const board = setup(...elements);
  start();
  expect(marked('Opacity')).toEqual(['100%']);
  choose('Opacity', '50%');
  for (const { id } of elements) expect(board.elements.get(id)).toMatchObject({ opacity: 0.5 });
  act(() => board.change([{ ...text, opacity: 0.25 }]));
  expect(marked('Opacity')).toEqual([]);
  act(() => board.undo());
  act(() => board.undo());
  expect(board.elements.get('rectangle')).toEqual(rectangle);
});

test('text, notes and code have a size, and one from dragging is none of them', () => {
  const board = setup(sticky, text, rectangle);
  start();
  expect(marked('Text size')).toEqual(['Medium']);
  choose('Text size', 'Extra large');
  expect(board.elements.get('sticky')).toMatchObject({ fontSize: 36 });
  expect(board.elements.get('text')).toMatchObject({ fontSize: 36, height: 45 });
  expect(board.elements.get('rectangle')).toEqual(rectangle);
  act(() => board.change([{ ...sticky, fontSize: 23.5 }]));
  act(() => board.change([{ ...text, fontSize: 23.5 }]));
  expect(marked('Text size')).toEqual([]);
  press('c');
  expect(marked('Text size')).toEqual(['Small']);
});

test('a shape has a color and a size for its text only when it has one', () => {
  const box = { ...rectangle, width: 200 };
  const board = setup(box, { ...ellipse, z: 1 });
  start();
  const has = (name: string) => screen.queryByRole('group', { name }) !== null;
  expect([has('Text'), has('Text size')]).toEqual([false, false]);
  act(() => board.change([{ ...box, text: 'Login' }]));
  expect(marked('Text')).toEqual(['Automatic']);
  expect(marked('Text size')).toEqual(['Medium']);
  choose('Text', 'Red');
  choose('Text size', 'Large');
  expect(board.elements.get('rectangle')).toMatchObject({ color: '#dc2626', fontSize: 28 });
  expect(board.elements.get('ellipse')).toEqual({ ...ellipse, z: 1 });
  // Before drawing there is no text yet.
  press('r');
  expect([has('Text'), has('Text size')]).toEqual([false, false]);
});

test('an arrow has a color and a size for its text only when it has one', () => {
  const board = setup(arrow);
  start();
  const has = (name: string) => screen.queryByRole('group', { name }) !== null;
  expect([has('Text'), has('Text size')]).toEqual([false, false]);
  press('Enter');
  const field = screen.getByRole('textbox', { name: 'Arrow text' });
  fireEvent.change(field, { target: { value: 'yes' } });
  fireEvent.keyDown(field, { key: 'Escape' });
  choose('Text', 'Red');
  choose('Text size', 'Small');
  const { color, fontSize, ...rest } = board.elements.get('arrow') as ArrowElement;
  expect(rest).toEqual({ ...arrow, text: 'yes' });
  expect(color).toBe('#dc2626');
  expect(marked('Text size')).toEqual(['Small']);
  expect(fontSize).toBeLessThan(20);
});

test('the text field of an attached arrow follows when someone else moves its shape', () => {
  const box = { ...rectangle, width: 100, height: 100 };
  const attached = { ...arrow, z: 1, start: { x: 300, y: 50 }, endBinding: 'rectangle' };
  const board = setup(box, attached);
  const list = screen.getByRole('listbox');
  act(() => list.focus());
  // From the list of elements, where the arrow is the second one.
  for (const key of ['ArrowDown', 'Enter']) act(() => fireEvent.keyDown(list, { key }));
  const field = screen.getByRole('textbox', { name: 'Arrow text' });
  fireEvent.change(field, { target: { value: 'yes' } });
  const placeOf = () => /translate\((.+?)px, (.+?)px\)/.exec(field.style.transform)?.slice(1);
  const before = placeOf()?.map(Number) ?? [];
  act(() => board.change([{ ...box, y: 200 }]));
  const after = placeOf()?.map(Number) ?? [];
  expect(after[1]).toBeGreaterThan((before[1] ?? 0) + 50);
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(board.elements.get('arrow')).toEqual({ ...attached, text: 'yes' });
});

test('Enter opens the text of a shape, and a screen reader hears what someone else writes', async () => {
  const board = setup(rectangle);
  press('a', { ctrlKey: true });
  press('Enter');
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Shape text' });
  expect(document.activeElement).toBe(field);
  fireEvent.change(field, { target: { value: 'Login' } });
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(board.elements.get('rectangle')).toEqual({ ...rectangle, text: 'Login' });
  await expectOption('Rectangle “Login”');

  vi.useFakeTimers();
  // The board does not know who this is, so it counts as someone else.
  act(() => board.change([{ ...rectangle, text: 'Sign in' }]));
  act(() => vi.advanceTimersByTime(5_000));
  vi.useRealTimers();
  const status = screen.getAllByRole('status').map(({ textContent }) => textContent);
  expect(status).toContain('1 element changed, by someone else');
});

test('the text field of a note has the size and the opacity of its text', () => {
  setup({ ...sticky, fontSize: 28, opacity: 0.5 });
  press('a', { ctrlKey: true });
  press('Enter');
  const { style } = screen.getByRole('textbox', { name: 'Note text' });
  expect(style.fontSize).toBe('28px');
  expect(style.caretColor).not.toBe('');
});

test('the options have no accessibility problems', async () => {
  setup(arrow, text);
  start();
  const { violations } = await axe.run(screen.getByRole('region', { name: 'Style' }), {
    // jsdom has no layout, so there is no contrast to measure.
    rules: { 'color-contrast': { enabled: false } },
  });
  expect(violations.map(({ id }) => id)).toEqual([]);
});

describe('right angles', () => {
  const saved = (board: BoardDocument) => board.elements.get('arrow') as ArrowElement;

  test('are chosen for a selected arrow, in one step, and leave the rest of it', () => {
    const points = [{ x: 20, y: 80 }];
    const board = setup({ ...arrow, bend: 0.25, points });
    start();
    expect(marked('Curve')).toEqual([]);
    choose('Curve', 'Right angles');
    expect(marked('Curve')).toEqual(['Right angles']);
    expect(saved(board)).toEqual({ ...arrow, bend: 0.25, points, route: 'elbow' });
    act(() => board.undo());
    expect(saved(board)).toEqual({ ...arrow, bend: 0.25, points });
  });

  test.each([
    ['Straight', 0],
    ['Curved to the left', -0.25],
    ['Curved to the right', 0.25],
  ])('%s takes them away, with the points', (curve, bend) => {
    const board = setup({ ...arrow, route: 'elbow', points: [{ x: 20, y: 80 }] });
    start();
    choose('Curve', curve);
    expect(saved(board)).toEqual({ ...arrow, route: null, bend, points: [] });
    expect(marked('Curve')).toEqual([curve]);
  });

  test.each(['a', 'l'])('are chosen before drawing with %s, and kept for the next one', (tool) => {
    const board = setup();
    press(tool);
    openPanel();
    expect(marked('Curve')).toEqual(['Straight']);
    choose('Curve', 'Right angles');
    for (const _ of [1, 2]) {
      press(tool);
      press('Enter');
      expect(last(board)).toMatchObject({ type: 'arrow', route: 'elbow' });
    }
    press(tool);
    choose('Curve', 'Curved to the left');
    press('Enter');
    expect(last(board)).toMatchObject({ route: null, bend: -0.25 });
  });

  test('chosen for a selected arrow, they are for the next one too', () => {
    const board = setup(arrow);
    start();
    choose('Curve', 'Right angles');
    press('a');
    expect(marked('Curve')).toEqual(['Right angles']);
    press('Enter');
    expect(last(board)).toMatchObject({ route: 'elbow' });
  });

  test('with other arrows in the selection, no choice is marked', () => {
    const board = setup({ ...arrow, route: 'elbow' }, { ...arrow, id: 'straight', z: 1 });
    start();
    expect(marked('Curve')).toEqual([]);
    choose('Curve', 'Right angles');
    expect(marked('Curve')).toEqual(['Right angles']);
    expect(board.elements.get('straight')).toMatchObject({ route: 'elbow' });
  });

  test('a shape has no such choice', () => {
    setup(rectangle);
    start();
    expect(screen.queryByRole('group', { name: 'Curve' })).toBeNull();
  });
});
