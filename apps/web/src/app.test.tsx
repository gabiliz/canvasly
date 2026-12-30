import { act, fireEvent, screen, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { expectNoViolations, renderApp, stubApi } from './pages/test-app.tsx';
import { stubCanvas } from './test-canvas.ts';

async function setup(path = '/demo') {
  stubCanvas({ width: 800, height: 600 });
  // The demo needs no account, so it asks the API for nothing.
  const api = stubApi({});
  const { container } = renderApp(path);
  await screen.findByRole('button', { name: 'Undo' });
  expect(api.calls).toEqual([]);
  const overlay = container.querySelectorAll('canvas')[1] as HTMLCanvasElement;
  const click = (x: number, y: number) =>
    act(() => {
      for (const type of ['pointerdown', 'pointerup'])
        overlay.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y }));
    });
  return { click };
}

test('draws with a shortcut, then undoes from the toolbar', async () => {
  const { click } = await setup();
  expect(screen.getByText('0 elements on the board')).toBeDefined();
  fireEvent.keyDown(document.body, { key: 'r' });
  expect(screen.getByRole('button', { name: 'Rectangle' }).ariaPressed).toBe('true');
  click(300, 300);
  expect(screen.getByText('1 element on the board')).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(screen.getByText('0 elements on the board')).toBeDefined();
  await expectNoViolations();
});

test('letters typed in a note are text and not shortcuts', async () => {
  const { click } = await setup();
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

test('Enter on a link follows it, also with a note selected', async () => {
  const { click } = await setup();
  fireEvent.keyDown(document.body, { key: 's' });
  click(300, 300);
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
  const link = screen.getByRole('link', { name: 'Back to the start page' });
  // Not prevented, so the browser clicks the link.
  expect(fireEvent.keyDown(link, { key: 'Enter' })).toBe(true);
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.keyDown(document.body, { key: 'Enter' });
  expect(screen.getByRole('textbox')).toBeDefined();
});

test('the command palette finds and runs a command', async () => {
  await setup();
  fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
  const search = screen.getByRole('combobox', { name: 'Search for a command' });
  expect(document.activeElement).toBe(search);
  await expectNoViolations();
  fireEvent.change(search, { target: { value: 'elli' } });
  fireEvent.click(await screen.findByRole('option', { name: /Ellipse/ }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('button', { name: 'Ellipse' }).ariaPressed).toBe('true');
});

test('the demo starts with as many elements as the address asks for', async () => {
  await setup('/demo?elements=30');
  expect(screen.getByText('30 elements on the board')).toBeDefined();
  expect(screen.getByText('Nothing here is saved.')).toBeDefined();
});

test.each([
  ['/demo', 0],
  ['/demo?elements=30', 30],
])('%s starts in Studio, and undo does not go back from it', async (path, count) => {
  await setup(path);
  const pressed = () =>
    within(screen.getByRole('group', { name: 'Look' }))
      .queryAllByRole('button', { pressed: true })
      .map((button) => button.textContent);
  expect(screen.getByRole('button', { name: 'Undo' }).ariaDisabled).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Board style' }));
  expect(pressed()).toEqual(['Studio']);
  fireEvent.click(screen.getByRole('button', { name: 'Cutting mat' }));
  expect(pressed()).toEqual(['Cutting mat']);
  for (let step = 0; step < 2; step++)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(pressed()).toEqual(['Studio']);
  expect(screen.getByText(`${count} elements on the board`)).toBeDefined();
});

test('an unknown address says so', async () => {
  renderApp('/nothing/here');
  await screen.findByRole('heading', { name: 'Page not found' });
  expect(document.title).toBe('Page not found – Canvasly');
  await expectNoViolations();
});
