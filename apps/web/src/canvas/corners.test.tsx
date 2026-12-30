import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import * as Y from 'yjs';
import { stubCanvas } from '../test-canvas.ts';
import { CanvasView } from './canvas-view.tsx';
import { BoardDocument } from './document.ts';
import { fontFamily } from './fonts.ts';

const css = readFileSync(join(import.meta.dirname, '../app.css'), 'utf8');
const THEME = '0.5rem';
const style = document.createElement('style');
style.textContent = `:root { --forge-radius-md: ${THEME}; } ${css}`;

beforeEach(() => document.head.append(style));
afterEach(() => {
  cleanup();
  style.remove();
});

/** A board with this saved in it. */
function open(saved: Record<string, unknown>): BoardDocument {
  stubCanvas({ width: 800, height: 600 });
  const doc = new Y.Doc();
  for (const [key, value] of Object.entries(saved)) doc.getMap('settings').set(key, value);
  const board = new BoardDocument([], doc);
  render(<CanvasView document={board} />);
  return board;
}

/** The radius that the interface gets, as `app.css` writes it. */
const interfaceRadius = () =>
  getComputedStyle(document.body).getPropertyValue('--forge-radius-md').trim();

const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'Board style' }));
const choices = () => screen.getByRole('group', { name: 'Corners' });
const marked = () =>
  within(choices())
    .queryAllByRole('button', { pressed: true })
    .map((button) => button.textContent);

test.each([
  ['nothing', {}, THEME, []],
  ['a value that makes no sense', { corners: 'pointy' }, THEME, []],
  ['square', { corners: 'square' }, '0rem', ['Square']],
  ['soft', { corners: 'soft' }, THEME, ['Soft']],
  ['round', { corners: 'round' }, `calc(1.75 * ${THEME})`, ['Round']],
])('a board with %s saved', (_, saved, radius, names) => {
  open(saved);
  expect(interfaceRadius()).toBe(radius);
  openMenu();
  expect(marked()).toEqual(names);
  expect(screen.queryByText(/^Not chosen yet/) !== null).toBe(names.length === 0);
});

test.each(['Square', 'Soft', 'Round'])('undoing the first choice, %s, leaves none', (name) => {
  const board = open({});
  openMenu();
  fireEvent.click(within(choices()).getByRole('button', { name }));
  expect(marked()).toEqual([name]);
  act(() => board.undo());
  expect(board.settings.corners).toBeUndefined();
  expect(marked()).toEqual([]);
  expect(interfaceRadius()).toBe(THEME);
  act(() => board.redo());
  expect(marked()).toEqual([name]);
});

test('Mono has the same families in the interface as on the canvas', () => {
  open({ font: 'mono' });
  const family = getComputedStyle(document.body)
    .getPropertyValue('--forge-font-family-sans')
    .trim();
  // Not loaded in this test, so the canvas has only the fallback.
  expect(family).toBe(`"JetBrains Mono", ${fontFamily('mono', '')}`);
});
