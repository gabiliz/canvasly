import type { CanvasElement } from '@canvasly/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { stubCanvas } from '../test-canvas.ts';
import { ellipse, frame, rectangle, sticky, text } from '../test-elements.ts';
import { CanvasView } from './canvas-view.tsx';
import { BoardDocument } from './document.ts';
import { LOOKS } from './looks.ts';

afterEach(cleanup);

function setup(elements: CanvasElement[], readOnly = false) {
  stubCanvas({ width: 800, height: 600 });
  const board = new BoardDocument(elements);
  render(<CanvasView document={board} readOnly={readOnly} />);
  return board;
}

const press = (key: string, init = {}) =>
  act(() => fireEvent.keyDown(document.body, { key, ...init }));
const selectAll = () => press('a', { ctrlKey: true });
const panel = () => screen.queryByRole('region', { name: 'Style' });
const open = () => fireEvent.click(screen.getByRole('button', { name: 'Style' }));
const choose = (group: string, name: string) =>
  fireEvent.click(within(screen.getByRole('group', { name: group })).getByRole('button', { name }));
const isPressed = (group: string, name: string) =>
  within(screen.getByRole('group', { name: group }))
    .getByRole('button', { name })
    .getAttribute('aria-pressed') === 'true';

test('is there only when something can have a style, and never for viewers', () => {
  setup([rectangle]);
  expect(panel()).toBeNull();
  selectAll();
  expect(panel()).not.toBeNull();
  cleanup();
  setup([rectangle], true);
  selectAll();
  expect(panel()).toBeNull();
});

test('changes everything selected in one step, each with what it can have', () => {
  const board = setup([rectangle, { ...ellipse, fill: '#bfdbfe' }, sticky, text]);
  selectAll();
  open();
  choose('Fill', 'No fill');
  choose('Text', 'Red');
  expect(board.elements.get('rectangle')).toMatchObject({ fill: 'none' });
  // A note always has a color.
  expect(board.elements.get('sticky')).toMatchObject({ fill: '#ffffff', color: '#dc2626' });
  expect(board.elements.get('text')).toMatchObject({ color: '#dc2626' });
  expect(board.elements.get('rectangle')).not.toHaveProperty('color');
  act(() => board.undo());
  expect(board.elements.get('sticky')).toMatchObject({ fill: '#ffffff' });
  expect(board.elements.get('text')).not.toHaveProperty('color', '#dc2626');
  expect(board.elements.get('rectangle')).toMatchObject({ fill: 'none' });
});

test('shows what the selection has in common, and follows other changes', () => {
  const board = setup([rectangle, { ...ellipse, fill: '#bfdbfe' }]);
  selectAll();
  open();
  expect(isPressed('Fill', 'White')).toBe(false);
  expect(isPressed('Thickness', 'Thin')).toBe(true);
  act(() => board.change([{ ...ellipse, strokeWidth: 8 }]));
  expect(isPressed('Fill', 'White')).toBe(true);
  expect(isPressed('Thickness', 'Thin')).toBe(false);
});

test('without a selection, chooses what the tool draws next', () => {
  const board = setup([]);
  press('r');
  open();
  choose('Line', 'Green');
  choose('Line style', 'Dashed');
  choose('Thickness', 'Thick');
  expect(board.canUndo).toBe(false);
  press('Enter');
  const [drawn] = board.elements.values();
  expect(drawn).toMatchObject({ stroke: '#16a34a', dash: 'dashed', strokeWidth: 8 });
});

test('the background is for everyone, and the grid can still be hidden for one', () => {
  const board = setup([]);
  const grid = () => screen.getByRole('button', { name: 'Grid' }).getAttribute('aria-pressed');
  fireEvent.click(screen.getByRole('button', { name: 'Board style' }));
  fireEvent.click(screen.getByRole('button', { name: 'Cutting mat' }));
  expect(board.settings).toEqual(LOOKS.mat.settings);
  expect(grid()).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Grid' }));
  expect(grid()).toBe('false');
  expect(board.settings.grid).toBe(true);
  act(() => board.undo());
  expect(board.settings).toMatchObject({ background: 'auto', gridColor: 'auto', grid: false });
});

test('a board with the blue mat of before keeps it, and only a click makes it green', () => {
  const board = setup([]);
  const blueMat = { background: '#1d4ed8', gridColor: '#ffffff', grid: true };
  act(() => board.changeSettings(blueMat));
  fireEvent.click(screen.getByRole('button', { name: 'Board style' }));
  expect(board.settings).toMatchObject(blueMat);
  // The colors are in a section that starts closed.
  fireEvent.click(screen.getByText('More colors'));
  expect(isPressed('Look', 'Cutting mat')).toBe(false);
  expect(isPressed('Background color', 'Blue')).toBe(true);
  choose('Look', 'Cutting mat');
  expect(isPressed('Look', 'Cutting mat')).toBe(true);
  expect(isPressed('Background color', 'Teal')).toBe(true);
});

test('shows only what the elements that are not locked can have', () => {
  const locked = { ...sticky, fill: '#fde68a', locked: true };
  const board = setup([rectangle, locked]);
  // Select all leaves the locked one out, and the list does not.
  const list = screen.getByRole('listbox', { name: 'Board elements' });
  act(() => list.focus());
  fireEvent.keyDown(list, { key: 'Home' });
  fireEvent.keyDown(list, { key: 'End', shiftKey: true });
  expect(within(list).getAllByRole('option', { selected: true })).toHaveLength(2);
  open();
  expect(screen.queryByRole('group', { name: 'Text size' })).toBeNull();
  choose('Fill', 'Blue');
  expect(isPressed('Fill', 'Blue')).toBe(true);
  expect(board.elements.get('sticky')).toEqual(locked);
});

test.each([
  { why: 'a lock', key: { key: 'L', ctrlKey: true, shiftKey: true } },
  { why: 'the eraser', key: { key: 'e' } },
])('gives the focus to the list of elements when it goes away with it: $why', ({ key }) => {
  setup([rectangle]);
  selectAll();
  const button = screen.getByRole('button', { name: 'Style' });
  act(() => button.focus());
  fireEvent.click(button);
  expect(document.activeElement).toBe(button);
  act(() => fireEvent.keyDown(button, key));
  expect(panel()).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('listbox', { name: 'Board elements' }));
});

test('goes away while everything that is selected is locked', () => {
  const board = setup([{ ...rectangle, locked: true }, ellipse]);
  // This leaves the locked one out.
  selectAll();
  expect(panel()).not.toBeNull();
  act(() => board.change([{ ...ellipse, locked: true }]));
  expect(panel()).toBeNull();
  // A tool still draws with a style of its own.
  press('r');
  expect(panel()).not.toBeNull();
});

test('has nothing for a frame, and leaves it out of what is selected with it', () => {
  setup([frame]);
  selectAll();
  expect(panel()).toBeNull();
  cleanup();
  const board = setup([frame, rectangle]);
  selectAll();
  open();
  choose('Fill', 'No fill');
  expect(board.elements.get('rectangle')).toMatchObject({ fill: 'none' });
  expect(board.elements.get('frame')).toEqual(frame);
});
