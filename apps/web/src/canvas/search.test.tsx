import type { CanvasElement } from '@canvasly/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { stubCanvas } from '../test-canvas.ts';
import { arrow, rectangle, sticky } from '../test-elements.ts';
import { CanvasView } from './canvas-view.tsx';
import { BoardDocument } from './document.ts';
import type { CanvasEngine } from './engine.ts';

afterEach(cleanup);

const note = (id: string, x: number, text: string) => ({ ...sticky, id, x, text });
const NOTES = [note('a', 0, 'Plan the ação'), note('b', 200, 'Another plan'), rectangle];

function setup(elements: CanvasElement[] = NOTES, readOnly = false) {
  stubCanvas({ width: 800, height: 600 });
  const board = new BoardDocument(elements);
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
  const press = (key: string, init: KeyboardEventInit = {}) =>
    act(() => fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init }));
  const field = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Find text' });
  // Testing Library does not know the role of this element yet.
  const bar = () => container.querySelector('search');
  const status = () => bar()?.querySelector('[role="status"]')?.textContent;
  return {
    board,
    container,
    engine,
    press,
    find: () => press('f', { ctrlKey: true }),
    field,
    type: (value: string) => fireEvent.change(field(), { target: { value } }),
    bar,
    status,
    announced: () => status()?.trim(),
    button: (name: string) => screen.getByRole<HTMLButtonElement>('button', { name }),
  };
}

test('Ctrl+F opens a bar with the focus in its field, also for viewers', () => {
  for (const readOnly of [false, true]) {
    const { find, field, bar } = setup(NOTES, readOnly);
    expect(bar()).toBeNull();
    find();
    expect(document.activeElement).toBe(field());
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();
  }
});

test('says the text of an arrow', () => {
  const { announced, find, type } = setup([{ ...arrow, text: 'yes' }]);
  find();
  type('yes');
  expect(announced()).toBe('1 of 1: Arrow “yes”');
});

test('says the text of a shape', () => {
  const { announced, find, type } = setup([{ ...rectangle, text: 'Login' }]);
  find();
  type('log');
  expect(announced()).toBe('1 of 1: Rectangle “Login”');
});

test('the command palette has it, for viewers too', async () => {
  const { press, field } = setup(NOTES, true);
  press('k', { ctrlKey: true });
  fireEvent.change(screen.getByRole('combobox', { name: 'Search for a command' }), {
    target: { value: 'Find' },
  });
  await act(async () => fireEvent.click(screen.getByRole('option', { name: /^Find text/ })));
  await vi.waitFor(() => expect(document.activeElement).toBe(field()));
});

test('opened from the palette, closing gives the focus back to where it was before', async () => {
  const { press, field, button } = setup();
  const list = screen.getByRole('listbox');
  act(() => list.focus());
  press('k', { ctrlKey: true });
  fireEvent.change(screen.getByRole('combobox', { name: 'Search for a command' }), {
    target: { value: 'Find' },
  });
  await act(async () => fireEvent.click(screen.getByRole('option', { name: /^Find text/ })));
  await vi.waitFor(() => expect(document.activeElement).toBe(field()));
  fireEvent.click(button('Close search'));
  expect(document.activeElement).toBe(list);
});

test('says how many were found, and what, without taking the focus from the field', () => {
  const { find, type, announced, field, press } = setup();
  find();
  expect(announced()).toBe('');
  type('PLAN');
  expect(announced()).toBe('1 of 2: Sticky note “Plan the ação”');
  press('Enter');
  expect(announced()).toBe('2 of 2: Sticky note “Another plan”');
  press('Enter');
  expect(announced()).toContain('1 of 2');
  press('Enter', { shiftKey: true });
  expect(announced()).toContain('2 of 2');
  type('acao');
  expect(announced()).toContain('1 of 1');
  type('nowhere');
  expect(announced()).toBe('No matches');
  expect(document.activeElement).toBe(field());
});

test('says the same match again', () => {
  const { find, type, press, status } = setup();
  find();
  type('acao');
  const first = status();
  press('Enter');
  expect(status()).not.toBe(first);
  expect(status()?.trim()).toBe(first?.trim());
});

test('has buttons for the previous and the next one', () => {
  const { find, type, button, announced } = setup();
  find();
  expect(button('Next match').disabled).toBe(true);
  type('plan');
  fireEvent.click(button('Next match'));
  expect(announced()).toContain('2 of 2');
  fireEvent.click(button('Previous match'));
  expect(announced()).toContain('1 of 2');
});

test.each(['Escape', 'the close button'])(
  '%s gives the focus back, takes the outline away and keeps the selection',
  (way) => {
    const { engine, find, type, press, bar, button } = setup();
    act(() => engine.select(['rectangle']));
    const list = screen.getByRole('listbox');
    act(() => list.focus());
    const selection = engine.store.getState().selection;
    const outline = vi.spyOn(engine, 'focusElement');
    find();
    type('plan');
    if (way === 'Escape') press('Escape');
    else fireEvent.click(button('Close search'));
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(list);
    expect(engine.store.getState().selection).toEqual(selection);
    // Then the list outlines its own element again.
    expect(outline.mock.calls).toContainEqual([null]);
  },
);

test('Escape on a button of the bar closes it and keeps the selection', () => {
  const { engine, find, type, press, bar, button } = setup();
  act(() => engine.select(['rectangle']));
  find();
  type('plan');
  act(() => button('Next match').focus());
  press('Escape');
  expect(bar()).toBeNull();
  expect([...engine.store.getState().selection]).toEqual(['rectangle']);
  expect(document.activeElement).toBe(document.body);
});

test('Ctrl+F in the field selects it, and in another text field is left to the browser', () => {
  const { find, field, type } = setup();
  find();
  type('plan');
  field().setSelectionRange(4, 4);
  const inField = fireEvent.keyDown(field(), { key: 'f', ctrlKey: true });
  expect(inField).toBe(false);
  expect([field().selectionStart, field().selectionEnd]).toEqual([0, 4]);

  const other = document.createElement('textarea');
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  dialog.tabIndex = 0;
  document.body.append(other, dialog);
  for (const target of [other, dialog]) {
    // `true` means that nobody prevented what the browser does.
    expect(fireEvent.keyDown(target, { key: 'f', ctrlKey: true })).toBe(true);
    target.remove();
  }
});

test('Ctrl+F again, from the board, comes back to the field', () => {
  const { find, field } = setup();
  find();
  act(() => field().blur());
  find();
  expect(document.activeElement).toBe(field());
});

test('Ctrl+F from a button of the bar keeps where the focus goes back to', () => {
  const { find, button, press, type } = setup();
  const list = screen.getByRole('listbox');
  act(() => list.focus());
  find();
  type('plan');
  act(() => button('Next match').focus());
  find();
  press('Escape');
  expect(document.activeElement).toBe(list);
});

test('the arrow keys move the selection and not the outlined match', () => {
  const { engine, find, type, field, press } = setup();
  act(() => engine.select(['rectangle']));
  find();
  type('plan');
  act(() => field().blur());
  const outline = vi.spyOn(engine, 'focusElement');
  press('ArrowRight');
  expect(outline).toHaveBeenCalledWith(null);
});

test('has no accessibility violations', async () => {
  const { container, find, type } = setup();
  find();
  type('plan');
  const { violations } = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false } },
  });
  expect(violations).toEqual([]);
});
