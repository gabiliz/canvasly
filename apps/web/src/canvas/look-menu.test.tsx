import type { BoardSettings } from '@canvasly/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { stubCanvas } from '../test-canvas.ts';
import { sticky } from '../test-elements.ts';
import { CanvasView } from './canvas-view.tsx';
import { BoardDocument } from './document.ts';
import { LOOKS } from './looks.ts';

afterEach(cleanup);

function setup(settings: Partial<BoardSettings> = {}) {
  const context = stubCanvas({ width: 800, height: 600 });
  const board = new BoardDocument([sticky], undefined, settings);
  const { container } = render(<CanvasView document={board} />);
  const trigger = screen.getByRole('button', { name: 'Board style' });
  fireEvent.click(trigger);
  return { board, container, context, trigger };
}

const menu = () => screen.getByRole('dialog', { name: 'Board style' });
const group = (name: string) => within(menu()).getByRole('group', { name });
const labels = (name: string) =>
  within(group(name))
    .getAllByRole('button')
    .map((button) => button.textContent);
const pressed = (name: string) =>
  within(group(name))
    .queryAllByRole('button', { pressed: true })
    .map((button) => button.textContent);
const choose = (name: string, option: string) =>
  act(async () => fireEvent.click(within(group(name)).getByRole('button', { name: option })));

test('has the looks first, then four choices, and the colors in a closed section', () => {
  setup();
  expect(menu().textContent).toMatch(/^Everyone on the board sees it\./);
  const groups = within(menu())
    .getAllByRole('group')
    .map((each) => each.getAttribute('aria-label') ?? each.querySelector('legend')?.textContent);
  expect(groups.slice(0, 5)).toEqual(['Look', 'Lines', 'Corners', 'Font', 'Grid']);
  expect(labels('Look')).toEqual([
    'Studio',
    'Notebook',
    'Cutting mat',
    'Blueprint',
    'Chalkboard',
    'Stickers',
  ]);
  expect(labels('Font')).toEqual(['Simple', 'By hand', 'Rounded', 'Mono']);
  expect(labels('Grid')).toEqual(['None', 'Dots', 'Lines', 'Ruled']);
  const more = within(menu()).getByText('More colors').closest('details') as HTMLDetailsElement;
  expect(more.open).toBe(false);
  expect([...more.querySelectorAll('legend')].map((legend) => legend.textContent)).toEqual([
    'Background color',
    'Grid color',
  ]);
  for (const name of ['Clean', 'Sketch', 'Playful', 'Plain', 'Graph paper'])
    expect(within(group('Look')).queryByRole('button', { name })).toBeNull();
});

test.each(Object.values(LOOKS))('$label writes all of its settings in one step', async (look) => {
  const { board } = setup();
  const before = board.settings;
  expect(pressed('Look')).toEqual([]);
  await choose('Look', look.label);
  expect(board.settings).toEqual(look.settings);
  expect(pressed('Look')).toEqual([look.label]);
  act(() => board.undo());
  expect(board.settings).toEqual(before);
  expect(board.canUndo).toBe(false);
  expect(pressed('Look')).toEqual([]);
});

test('no look is marked after one option changes, and the board still remembers which it was', () => {
  const { board } = setup(LOOKS.mat.settings);
  expect(pressed('Look')).toEqual(['Cutting mat']);
  fireEvent.click(within(group('Corners')).getByRole('button', { name: 'Round' }));
  expect(pressed('Look')).toEqual([]);
  expect(board.settings).toEqual({ ...LOOKS.mat.settings, corners: 'round' });
  fireEvent.click(within(group('Corners')).getByRole('button', { name: 'Square' }));
  expect(pressed('Look')).toEqual(['Cutting mat']);
  // A look with a background that someone chose.
  act(() => board.changeSettings({ background: '#1d4ed8' }));
  expect(pressed('Look')).toEqual([]);
});

test('the paper and the grid of the look are on offer, and nothing twice', () => {
  const { board } = setup(LOOKS.studio.settings);
  fireEvent.click(within(menu()).getByText('More colors'));
  const colors = (name: string) => within(group(name));
  const isPressed = (name: string, color: string) =>
    colors(name).getByRole('button', { name: color }).getAttribute('aria-pressed');
  expect(isPressed('Background color', 'Studio')).toBe('true');
  expect(isPressed('Grid color', 'Studio')).toBe('true');
  // The way back after another color, without choosing the whole look again.
  fireEvent.click(colors('Background color').getByRole('button', { name: 'Cream' }));
  expect(isPressed('Background color', 'Studio')).toBe('false');
  fireEvent.click(colors('Background color').getByRole('button', { name: 'Studio' }));
  expect(board.settings).toEqual(LOOKS.studio.settings);
  // The paper of the cutting mat already was one of the colors.
  act(() => board.changeSettings(LOOKS.mat.settings));
  expect(colors('Background color').queryByRole('button', { name: 'Cutting mat' })).toBeNull();
  expect(isPressed('Background color', 'Teal')).toBe('true');
});

test('each kind of grid is shown, and None only hides it', () => {
  const { board } = setup(LOOKS.notebook.settings);
  const change = vi.spyOn(board, 'changeSettings');
  const click = (name: string) =>
    fireEvent.click(within(group('Grid')).getByRole('button', { name }));
  expect(pressed('Grid')).toEqual(['Ruled']);
  click('None');
  expect(change).toHaveBeenLastCalledWith({ grid: false }, [], expect.any(Function));
  expect(pressed('Grid')).toEqual(['None']);
  expect(board.settings.gridStyle).toBe('ruled');
  for (const [name, gridStyle] of [
    ['Dots', 'dots'],
    ['Lines', 'lines'],
    ['Ruled', 'ruled'],
  ] as const) {
    click(name);
    expect(change).toHaveBeenLastCalledWith({ gridStyle, grid: true }, [], expect.any(Function));
    expect(pressed('Grid')).toEqual([name]);
  }
});

test('a board without a look has none marked, and a grid of lines', () => {
  const { board } = setup();
  expect(pressed('Look')).toEqual([]);
  expect(pressed('Grid')).toEqual(['None']);
  act(() => board.changeSettings({ grid: true }));
  expect(pressed('Grid')).toEqual(['Lines']);
  expect(board.settings).not.toHaveProperty('gridStyle');
});

test('hiding the grid with G is still only for one person', () => {
  const { board } = setup(LOOKS.studio.settings);
  const grid = () => screen.getByRole('button', { name: 'Grid' }).getAttribute('aria-pressed');
  expect(grid()).toBe('true');
  act(() => fireEvent.keyDown(document.body, { key: 'g' }));
  expect(grid()).toBe('false');
  expect(board.settings).toEqual(LOOKS.studio.settings);
  expect(pressed('Look')).toEqual(['Studio']);
  expect(board.canUndo).toBe(false);
});

test('Mono changes the interface and the text on the board', async () => {
  const { board } = setup();
  await choose('Font', 'Mono');
  expect(board.settings.font).toBe('mono');
  expect(document.body.dataset.boardFont).toBe('mono');
  expect(pressed('Font')).toEqual(['Mono']);
});

test('the pictures have the colors of the looks, and are only decoration', () => {
  stubCanvas({ width: 800, height: 600 });
  const colors = new Set<unknown>();
  const context = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
  for (const name of ['fillStyle', 'strokeStyle'])
    Object.defineProperty(context, name, { set: (color) => colors.add(color) });
  render(<CanvasView document={new BoardDocument()} />);
  colors.clear();
  fireEvent.click(screen.getByRole('button', { name: 'Board style' }));
  for (const { ink, fills, settings, label } of Object.values(LOOKS)) {
    expect(colors).toContain(ink);
    for (const fill of [fills.rectangle, fills.diamond])
      if (fill !== 'none') expect(colors).toContain(fill);
    if (settings.grid) expect(colors).toContain(settings.gridColor);
    const button = screen.getByRole('button', { name: label });
    const canvas = button.querySelector('canvas') as HTMLCanvasElement;
    expect(canvas.closest('[aria-hidden="true"]')).not.toBeNull();
    const paper = document.createElement('div');
    paper.style.background = settings.background;
    expect(canvas.style.background).toBe(paper.style.background);
  }
});

test('has nothing that axe finds, open or closed', async () => {
  setup(LOOKS.studio.settings);
  const check = async () => {
    const { violations } = await axe.run(menu(), {
      // jsdom has no layout, so it cannot measure contrast.
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(violations).toEqual([]);
  };
  await check();
  const more = within(menu()).getByText('More colors').closest('details') as HTMLDetailsElement;
  more.open = true;
  await check();
});

test('viewers see the look and cannot change it', () => {
  stubCanvas({ width: 800, height: 600 });
  render(
    <CanvasView document={new BoardDocument([], undefined, LOOKS.blueprint.settings)} readOnly />,
  );
  expect(screen.queryByRole('button', { name: 'Board style' })).toBeNull();
  expect(document.body.dataset).toMatchObject({ boardCorners: 'square', boardFont: 'mono' });
  expect(screen.getByRole('button', { name: 'Grid' }).getAttribute('aria-pressed')).toBe('true');
});
