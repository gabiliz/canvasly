import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { App } from './app.tsx';
import { stubCanvas } from './test-canvas.ts';

afterEach(cleanup);

function setup() {
  stubCanvas({ width: 800, height: 600 });
  const { container } = render(<App />);
  const overlay = container.querySelectorAll('canvas')[1] as HTMLCanvasElement;
  const click = (x: number, y: number) =>
    act(() => {
      for (const type of ['pointerdown', 'pointerup'])
        overlay.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y }));
    });
  return { container, click };
}

async function expectNoViolations(container: HTMLElement) {
  // jsdom has no layout, so it cannot measure contrast.
  const { violations } = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false } },
  });
  expect(violations).toEqual([]);
}

test('draws with a shortcut, then undoes from the toolbar', async () => {
  const { container, click } = setup();
  expect(screen.getByText('0 elements on the board')).toBeDefined();
  fireEvent.keyDown(document.body, { key: 'r' });
  expect(screen.getByRole('button', { name: 'Rectangle' }).ariaPressed).toBe('true');
  click(300, 300);
  expect(screen.getByText('1 elements on the board')).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(screen.getByText('0 elements on the board')).toBeDefined();
  await expectNoViolations(container);
});

test('letters typed in a note are text and not shortcuts', () => {
  const { click } = setup();
  fireEvent.keyDown(document.body, { key: 's' });
  click(300, 300);
  const field = screen.getByRole('textbox', { name: 'Note text' });
  expect(document.activeElement).toBe(field);
  fireEvent.keyDown(field, { key: 'r' });
  fireEvent.change(field, { target: { value: 'r' } });
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.getByRole('button', { name: 'Select' }).ariaPressed).toBe('true');
});

test('the command palette finds and runs a command', async () => {
  const { container } = setup();
  fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
  const search = screen.getByRole('combobox', { name: 'Search for a command' });
  expect(document.activeElement).toBe(search);
  await expectNoViolations(container);
  fireEvent.change(search, { target: { value: 'elli' } });
  fireEvent.click(await screen.findByRole('option', { name: /Ellipse/ }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('button', { name: 'Ellipse' }).ariaPressed).toBe('true');
});
