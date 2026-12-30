import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { stubCanvas } from '../test-canvas.ts';
import { rectangle } from '../test-elements.ts';
import { CanvasView } from './canvas-view.tsx';
import { BoardDocument } from './document.ts';
import { TOOL_COMMANDS } from './tool-commands.ts';
import { toolsThatFit } from './toolbar-fit.ts';

afterEach(cleanup);

/** jsdom has no layout. A tool is 36 wide, and what is beside the tools takes 60. */
function stubLayout(rail: number) {
  const widths = (element: HTMLElement) => {
    if (element.tagName === 'BUTTON') return 36;
    if (element.tagName === 'FIELDSET') return 40;
    return element.querySelector('fieldset') ? 100 : 0;
  };
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return widths(this);
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(rail);
}

interface Setup {
  rail?: number;
  readOnly?: boolean;
  share?: boolean;
}

function setup({ rail = 1000, readOnly = false, share = false }: Setup = {}) {
  stubCanvas({ width: 800, height: 600 });
  stubLayout(rail);
  const board = new BoardDocument([]);
  const { container } = render(
    <CanvasView
      document={board}
      readOnly={readOnly}
      share={share && <button type="button">Share</button>}
    />,
  );
  return { board, container };
}

const tools = () =>
  within(screen.getByRole('group', { name: 'Tools' }))
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label'));
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const queryButton = (name: string) => screen.queryByRole('button', { name });
const announced = () =>
  screen
    .getAllByRole('status')
    .map((status) => status.textContent)
    .join();

test.each([
  ['there is no layout', 0, 9],
  ['there is room for all', 324, 9],
  ['one place is missing', 323, 7],
  ['there is room for one', 36, 0],
  ['there is no room', 20, 0],
])('when %s, %i pixels keep %i tools', (_, room, count) => {
  expect(toolsThatFit(room, 36, 0, 9)).toBe(count);
});

test('the gap between tools counts', () => {
  expect(toolsThatFit(9 * 38 - 2, 36, 2, 9)).toBe(9);
  expect(toolsThatFit(9 * 38 - 3, 36, 2, 9)).toBe(7);
});

/** The toolbar has to work with whatever is in the list. */
describe.each([
  ['the tools there are', []],
  ['two more tools', ['poll', 'comment']],
])('with %s', (_, extra) => {
  const added = extra.map((name) => ({
    ...(TOOL_COMMANDS[1] as (typeof TOOL_COMMANDS)[number]),
    id: `tool-${name}`,
    label: name,
    shortcuts: [],
    tool: name as 'rectangle',
  }));
  const labels = () => TOOL_COMMANDS.map((command) => command.label);
  const withTools = (run: () => void) => () => {
    TOOL_COMMANDS.push(...added);
    try {
      run();
    } finally {
      TOOL_COMMANDS.splice(TOOL_COMMANDS.length - added.length, added.length);
    }
  };

  test(
    'all of them are in the toolbar when they fit',
    withTools(() => {
      setup();
      expect(tools()).toEqual(labels());
      expect(queryButton('More tools')).toBeNull();
    }),
  );

  test(
    'the last ones are in “More tools” when they do not',
    withTools(() => {
      // 268 for the tools is 7 places.
      setup({ rail: 328 });
      expect(tools()).toEqual([...labels().slice(0, 6), 'More tools']);
      fireEvent.click(button('More tools'));
      const menu = screen.getByRole('dialog', { name: 'More tools' });
      expect(
        within(menu)
          .getAllByRole('button')
          .map((item) => item.textContent),
      ).toEqual(labels().slice(6));
    }),
  );
});

test('the button of “More tools” shows the current one, and Enter uses it', () => {
  // Only the first tool stays, so the rectangle is in the list.
  const { board } = setup({ rail: 132 });
  fireEvent.click(button('More tools'));
  // A click from the keyboard, which has no count.
  fireEvent.click(button('Rectangle'), { detail: 0 });
  expect(screen.queryByRole('dialog')).toBeNull();
  const more = button('More tools, Rectangle selected');
  expect(document.activeElement).toBe(more);
  expect(more.hasAttribute('data-current')).toBe(true);
  expect(fireEvent.keyDown(more, { key: 'Enter' })).toBe(false);
  expect([...board.elements.values()].map(({ type }) => type)).toEqual(['rectangle']);
});

test('a tool chosen with the pointer leaves the focus on the board', () => {
  setup({ rail: 328 });
  const more = button('More tools');
  // The press is prevented, so it moves no focus.
  expect(fireEvent.mouseDown(more)).toBe(false);
  fireEvent.click(more, { detail: 1 });
  expect(fireEvent.mouseDown(button('Code'))).toBe(false);
  act(() => {
    fireEvent.click(button('Code'), { detail: 1 });
  });
  expect(document.activeElement).toBe(document.body);
  expect(button('More tools, Code selected')).toBeDefined();
});

test('an editor has the board style in the corner, and history at the bottom', async () => {
  const { container } = setup({ share: true });
  expect(button('Board style')).toBeDefined();
  expect(button('Share')).toBeDefined();
  expect(button('Undo')).toBeDefined();
  expect(button('Zoom to fit')).toBeDefined();
  expect(button('Grid')).toBeDefined();
  // jsdom has no layout, so it cannot measure contrast.
  const { violations } = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false } },
  });
  expect(violations).toEqual([]);
});

test('a viewer keeps zoom, fit and grid, and cannot change the board', () => {
  setup({ readOnly: true });
  expect(queryButton('Board style')).toBeNull();
  expect(queryButton('Undo')).toBeNull();
  expect(queryButton('Redo')).toBeNull();
  expect(button('Zoom out')).toBeDefined();
  expect(button('Zoom to fit')).toBeDefined();
  expect(button('Grid')).toBeDefined();
});

test('the eraser comes after Code, has no style, and Enter adds nothing', () => {
  const { board } = setup();
  expect(tools().slice(-3, -1)).toEqual(['Code', 'Eraser']);
  fireEvent.keyDown(window, { key: 'e' });
  expect(button('Eraser').getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByRole('region', { name: 'Style' })).toBeNull();
  expect(screen.queryByText('Click or drag on the board, or')).toBeNull();
  fireEvent.keyDown(button('Eraser'), { key: 'Enter' });
  fireEvent.keyDown(window, { key: 'Enter' });
  expect(board.elements.size).toBe(0);
  expect(announced()).toContain('Eraser: drag over what to erase, or press Delete');
});

test('a screen reader hears how many elements were erased', () => {
  stubCanvas({ width: 800, height: 600 });
  const board = new BoardDocument([rectangle, { ...rectangle, id: 'other', x: 200 }]);
  const { container } = render(<CanvasView document={board} />);
  fireEvent.keyDown(window, { key: 'e' });
  const overlay = container.querySelectorAll('canvas')[1] as HTMLCanvasElement;
  // The board is centered, so these cross both of them.
  fireEvent.pointerDown(overlay, { clientX: 200, clientY: 300, pointerId: 1 });
  act(() => {
    fireEvent.pointerUp(overlay, { clientX: 600, clientY: 300, pointerId: 1 });
  });
  expect(board.elements.size).toBe(0);
  expect(announced()).toContain('2 elements erased');
});

test('a viewer has no eraser', () => {
  setup({ readOnly: true });
  expect(queryButton('Eraser')).toBeNull();
  fireEvent.keyDown(window, { key: 'e' });
  expect(announced()).not.toContain('Eraser');
});

test('the laser pointer comes after the eraser, has no style, and Enter adds nothing', () => {
  const { board } = setup();
  expect(tools().slice(-2)).toEqual(['Eraser', 'Laser pointer']);
  fireEvent.keyDown(window, { key: 'k' });
  expect(button('Laser pointer').getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByRole('region', { name: 'Style' })).toBeNull();
  // Neither the hint nor its button.
  expect(screen.queryByText('Click or drag on the board, or')).toBeNull();
  expect(screen.queryByRole('button', { name: /\(Enter\)/ })).toBeNull();
  fireEvent.keyDown(button('Laser pointer'), { key: 'Enter' });
  fireEvent.keyDown(window, { key: 'Enter' });
  expect(board.elements.size).toBe(0);
  expect(button('Laser pointer').getAttribute('aria-pressed')).toBe('true');
  expect(announced()).toContain('Laser pointer: only works with a pointer');
});

test('a viewer has no laser pointer', () => {
  setup({ readOnly: true });
  expect(queryButton('Laser pointer')).toBeNull();
  fireEvent.keyDown(window, { key: 'k' });
  expect(announced()).not.toContain('Laser pointer');
});

test('the frame has the key F, no style, and Enter adds one', () => {
  const { board } = setup();
  fireEvent.keyDown(document.body, { key: 'f' });
  expect(button('Frame').getAttribute('aria-pressed')).toBe('true');
  expect(announced()).toContain('Frame: press Enter to add');
  expect(screen.queryByRole('region', { name: 'Style' })).toBeNull();
  fireEvent.keyDown(document.body, { key: 'Enter' });
  const [added] = [...board.elements.values()];
  expect(added).toMatchObject({ type: 'frame', name: 'Frame 1' });
  expect(announced()).toContain('Frame “Frame 1”, 0 elements added');
  // It is selected now, and has no style either.
  expect(screen.queryByRole('region', { name: 'Style' })).toBeNull();
});
