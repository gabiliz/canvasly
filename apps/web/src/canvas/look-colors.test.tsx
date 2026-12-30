import type { ArrowElement, CanvasElement, LookName, RectangleElement } from '@canvasly/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, onTestFinished, test } from 'vitest';
import * as Y from 'yjs';
import { stubCanvas } from '../test-canvas.ts';
import { arrow, ellipse, frame, rectangle, sticky, text } from '../test-elements.ts';
import { CanvasView } from './canvas-view.tsx';
import { readableOn } from './colors.ts';
import { BoardDocument } from './document.ts';
import { CanvasEngine } from './engine.ts';
import { asChosen, stylesWithLook, withLook } from './look-colors.ts';
import { LOOKS } from './looks.ts';
import { DEFAULT_STYLES, styleKeys, widthsOf } from './styles.ts';
import { textColorOf } from './text.ts';

afterEach(cleanup);

const { rectangle: OLD, diamond: OLD_DIAMOND, ellipse: OLD_ELLIPSE } = DEFAULT_STYLES;
const { studio, mat, blueprint, chalk } = LOOKS;
const LOOK_NAMES = Object.keys(LOOKS) as LookName[];
const CHOSEN = '#ff0000';

/** As drawn before there were looks. */
const oldBox: RectangleElement = { ...rectangle, fill: OLD.fill, stroke: OLD.stroke };
const pen: CanvasElement = {
  id: 'pen',
  type: 'freehand',
  z: 0,
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  rotation: 0,
  points: [{ x: 0, y: 0 }],
  stroke: DEFAULT_STYLES.freehand.stroke,
};
const line: CanvasElement = { ...arrow, id: 'line', startHead: 'none', endHead: 'none' };
const code: CanvasElement = {
  ...text,
  id: 'code',
  type: 'code',
  language: 'json',
  theme: 'dark',
};
/** The fields that the look of a board gives, all of them the default. */
const given = (fill: string, stroke: string) => ({
  fill,
  stroke,
  lookFill: fill,
  lookStroke: stroke,
});

describe('the rule', () => {
  test.each(LOOK_NAMES)('%s colors everything that has the old defaults', (name) => {
    const { fills, ink } = LOOKS[name];
    expect(withLook(oldBox, name)).toEqual({ ...oldBox, ...given(fills.rectangle, ink) });
    const diamond = { ...oldBox, ...OLD_DIAMOND, shape: 'diamond' } as const;
    expect(withLook(diamond, name)).toEqual({ ...diamond, ...given(fills.diamond, ink) });
    const round = { ...ellipse, fill: OLD_ELLIPSE.fill, stroke: OLD_ELLIPSE.stroke };
    expect(withLook(round, name)).toEqual({ ...round, ...given(fills.ellipse, ink) });
    const note = { ...sticky, fill: DEFAULT_STYLES.sticky.fill };
    expect(withLook(note, name)).toEqual({ ...note, fill: fills.sticky, lookFill: fills.sticky });
    for (const element of [arrow, line, pen]) {
      const before = {
        ...element,
        stroke: element === pen ? pen.stroke : DEFAULT_STYLES.arrow.stroke,
      } as CanvasElement;
      expect(withLook(before, name)).toEqual({ ...before, stroke: ink, lookStroke: ink });
    }
  });

  test('a color of another kind of element is not a default', () => {
    // The old colors of a diamond, on a box.
    const box = { ...rectangle, fill: OLD_DIAMOND.fill, stroke: OLD_DIAMOND.stroke };
    expect(withLook(box, 'mat')).toBe(box);
  });

  test('text, code and the highlighter are not part of it', () => {
    const highlighter = { ...pen, brush: 'highlighter', stroke: '#facc15' } as CanvasElement;
    const likeThePen = { ...highlighter, stroke: pen.stroke } as CanvasElement;
    for (const element of [text, code, highlighter, likeThePen])
      expect(withLook(element, 'chalk')).toBe(element);
  });

  test('from look to look, each color goes on its own, and what is the same stays the same', () => {
    const box = { ...withLook(oldBox, 'blueprint'), stroke: CHOSEN, lookStroke: null };
    expect(box).toMatchObject({ fill: 'none', lookFill: 'none' });
    expect(withLook(box as CanvasElement, 'chalk')).toBe(box);
    expect(withLook(box as CanvasElement, 'studio')).toEqual({
      ...box,
      fill: studio.fills.rectangle,
      lookFill: studio.fills.rectangle,
    });
  });

  test('a chosen color stays, also when it is the one that the look gave', () => {
    const chosen = { ...oldBox, ...given(mat.fills.rectangle, mat.ink), lookFill: null };
    expect(withLook(chosen, 'studio')).toMatchObject({
      fill: mat.fills.rectangle,
      lookFill: null,
      stroke: studio.ink,
    });
    // Another color than the mark, as a tab from before the looks leaves it.
    const byOldTab = { ...oldBox, ...given(mat.fills.rectangle, mat.ink), fill: CHOSEN };
    expect(withLook(byOldTab, 'studio')).toMatchObject({ fill: CHOSEN, stroke: studio.ink });
  });

  test('upper and lower case are the same color', () => {
    const old = { ...oldBox, fill: OLD.fill.toUpperCase() };
    expect(withLook(old, 'studio')).toMatchObject({ fill: studio.fills.rectangle });
    const marked = { ...oldBox, fill: '#ABCDEF', lookFill: '#abcdef' };
    expect(withLook(marked, 'studio')).toMatchObject({ fill: studio.fills.rectangle });
    const same = { ...oldBox, ...given(studio.fills.rectangle, studio.ink) };
    const upper = { ...same, fill: same.fill.toUpperCase() };
    expect(withLook(upper, 'studio')).toBe(upper);
  });

  test('only colors that a look gives are marked as chosen', () => {
    const style = { fill: CHOSEN, stroke: CHOSEN };
    expect(asChosen('rectangle', style)).toEqual({ ...style, lookFill: null, lookStroke: null });
    expect(asChosen('highlighter', { stroke: CHOSEN })).toEqual({ stroke: CHOSEN });
    expect(asChosen('text', { color: CHOSEN })).toEqual({ color: CHOSEN });
    expect(asChosen('arrow', { dash: 'dotted' })).toEqual({ dash: 'dotted' });
  });
});

describe('tools', () => {
  test('with a look and back without one are the styles of today', () => {
    for (const look of LOOK_NAMES) {
      const styles = stylesWithLook(DEFAULT_STYLES, undefined, look);
      const { fills, ink, strokeWidth } = LOOKS[look];
      expect(styles.diamond).toMatchObject({ ...given(fills.diamond, ink), strokeWidth });
      expect(styles.line).toMatchObject({ stroke: ink, lookStroke: ink, strokeWidth });
      expect(styles.freehand).toMatchObject({ stroke: ink, lookStroke: ink, strokeWidth: 5 });
      expect(styles.highlighter).toEqual(DEFAULT_STYLES.highlighter);
      expect(styles.text).toEqual(DEFAULT_STYLES.text);
      expect(styles.code).toEqual(DEFAULT_STYLES.code);
      expect(stylesWithLook(styles, look, undefined)).toStrictEqual(DEFAULT_STYLES);
    }
  });

  test('thin, medium and thick are multiples of the width of the look, except for brushes', () => {
    for (const tool of ['rectangle', 'diamond', 'ellipse', 'arrow', 'line'] as const) {
      expect(widthsOf(tool, undefined)).toEqual([2, 4, 8]);
      expect(widthsOf(tool, 'studio')).toEqual([2, 4, 8]);
      expect(widthsOf(tool, 'blueprint')).toEqual([1.5, 3, 6]);
    }
    expect(widthsOf('freehand', 'blueprint')).toEqual([2.5, 5, 10]);
    expect(widthsOf('highlighter', 'blueprint')).toEqual([12, 20, 36]);
  });

  test('a tool stays thick from look to look', () => {
    const thick = {
      ...DEFAULT_STYLES,
      arrow: { ...DEFAULT_STYLES.arrow, strokeWidth: 8 },
    };
    const inChalk = stylesWithLook(thick, undefined, 'chalk');
    expect(inChalk.arrow.strokeWidth).toBe(4 * chalk.strokeWidth);
    expect(stylesWithLook(inChalk, 'chalk', 'blueprint').arrow.strokeWidth).toBe(6);
  });

  test('the marks are not something to choose', () => {
    for (const tool of Object.keys(DEFAULT_STYLES) as (keyof typeof DEFAULT_STYLES)[])
      expect(styleKeys(tool).filter((key) => key.startsWith('look'))).toEqual([]);
  });
});

/** Two people with the same board. `ids` decide who wins when both change the same property. */
function twoPeople(ids: [number, number], ...elements: CanvasElement[]) {
  stubCanvas({ width: 800, height: 600 });
  const start = new Y.Doc();
  new BoardDocument(elements, start);
  const [ana, bruno] = ids.map((id) => {
    const doc = new Y.Doc();
    doc.clientID = id;
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(start));
    const board = new BoardDocument([], doc);
    const root = document.createElement('div');
    const overlay = document.createElement('canvas');
    root.append(overlay);
    const layers = { root, scene: document.createElement('canvas'), overlay };
    const engine = new CanvasEngine(board, layers);
    onTestFinished(() => engine.destroy());
    const box = () => board.elements.get('rectangle') as RectangleElement;
    return { doc, board, engine, box };
  }) as [Person, Person];
  const sync = () => {
    const [a, b] = [Y.encodeStateAsUpdate(ana.doc), Y.encodeStateAsUpdate(bruno.doc)];
    Y.applyUpdate(ana.doc, b, 'other');
    Y.applyUpdate(bruno.doc, a, 'other');
    expect(ana.board.elements).toEqual(bruno.board.elements);
    expect(ana.board.settings).toEqual(bruno.board.settings);
  };
  return { ana, bruno, sync };
}
interface Person {
  readonly doc: Y.Doc;
  readonly board: BoardDocument;
  readonly engine: CanvasEngine;
  readonly box: () => RectangleElement;
}
/** These two have the same font, so changing between them does not wait for one. */
const { settings: toStudio } = studio;
const { settings: toMat } = mat;

describe('two people at once', () => {
  const box = { ...oldBox, ...given(studio.fills.rectangle, studio.ink) };

  test.each([
    ['Ana', [2, 1]],
    ['Bruno', [1, 2]],
  ] as [string, [number, number]][])('a color and a look, when %s wins', (winner, ids) => {
    const { ana, bruno, sync } = twoPeople(ids, box);
    ana.engine.select(['rectangle']);
    ana.engine.setStyle({ fill: CHOSEN });
    bruno.engine.changeSettings(toMat);
    sync();
    const wins = winner === 'Ana';
    // Both properties are from the same person, and the line is only from Bruno.
    expect(ana.box()).toMatchObject(
      wins
        ? { fill: CHOSEN, lookFill: null, stroke: mat.ink }
        : { fill: mat.fills.rectangle, lookFill: mat.fills.rectangle, stroke: mat.ink },
    );
    bruno.engine.changeSettings(toStudio);
    sync();
    expect(ana.box().fill).toBe(wins ? CHOSEN : studio.fills.rectangle);
  });

  test.each([
    ['Ana', [2, 1]],
    ['Bruno', [1, 2]],
  ] as [string, [number, number]][])(
    'an old tab that only writes `fill`, when %s wins',
    (winner, ids) => {
      const { ana, bruno, sync } = twoPeople(ids, box);
      (ana.doc.getMap('elements').get('rectangle') as Y.Map<unknown>).set('fill', CHOSEN);
      bruno.engine.changeSettings(toMat);
      sync();
      const wins = winner === 'Ana';
      expect(ana.box()).toMatchObject({
        fill: wins ? CHOSEN : mat.fills.rectangle,
        lookFill: mat.fills.rectangle,
      });
      bruno.engine.changeSettings(toStudio);
      sync();
      expect(ana.box().fill).toBe(wins ? CHOSEN : studio.fills.rectangle);
    },
  );

  test.each([[[2, 1]], [[1, 2]]] as [[number, number]][])(
    'an old tab changes the color before or after the look: %o',
    (ids) => {
      const { ana, bruno, sync } = twoPeople(ids, oldBox);
      const old = ana.doc.getMap('elements').get('rectangle') as Y.Map<unknown>;
      bruno.engine.changeSettings(toMat);
      sync();
      old.set('fill', CHOSEN);
      sync();
      bruno.engine.changeSettings(toStudio);
      sync();
      expect(ana.box()).toMatchObject({ fill: CHOSEN, stroke: studio.ink });
      // And on a board from before the looks.
      const second = twoPeople(ids, oldBox);
      (second.ana.doc.getMap('elements').get('rectangle') as Y.Map<unknown>).set('fill', CHOSEN);
      second.sync();
      second.bruno.engine.changeSettings(toMat);
      second.sync();
      expect(second.ana.box()).toMatchObject({ fill: CHOSEN, stroke: mat.ink });
    },
  );

  test.each([[[2, 1]], [[1, 2]]] as [[number, number]][])(
    'choosing the color that is there and a look: %o',
    (ids) => {
      const { ana, bruno, sync } = twoPeople(ids, box);
      ana.engine.select(['rectangle']);
      ana.engine.setStyle({ fill: box.fill });
      bruno.engine.changeSettings(toMat);
      sync();
      // The color and its mark come from the same person.
      const isChosen = ids[0] > ids[1];
      expect(ana.box()).toMatchObject(
        isChosen
          ? { fill: box.fill, lookFill: null }
          : { fill: mat.fills.rectangle, lookFill: mat.fills.rectangle },
      );
      bruno.engine.changeSettings(toStudio);
      sync();
      expect(ana.box().fill).toBe(isChosen ? box.fill : studio.fills.rectangle);
    },
  );

  test.each([[[2, 1]], [[1, 2]]] as [[number, number]][])(
    'two looks give one of them, and the next look changes it: %o',
    (ids) => {
      const { ana, bruno, sync } = twoPeople(ids, box);
      ana.engine.changeSettings(toMat);
      // The same font, or this one would wait.
      bruno.engine.changeSettings({ ...blueprint.settings, font: 'sans' });
      sync();
      const look = ana.board.settings.look as LookName;
      expect(ana.box()).toMatchObject(given(LOOKS[look].fills.rectangle, LOOKS[look].ink));
      ana.engine.changeSettings(toStudio);
      sync();
      expect(ana.box()).toMatchObject(given(studio.fills.rectangle, studio.ink));
    },
  );

  test.each([[[2, 1]], [[1, 2]]] as [[number, number]][])(
    'what was drawn before a look arrived stays, and changes with the next one: %o',
    (ids) => {
      const { ana, bruno, sync } = twoPeople(ids);
      ana.engine.setTool('rectangle');
      ana.engine.addInMiddle();
      bruno.engine.changeSettings(toMat);
      sync();
      const drawn = () => [...ana.board.elements.values()][0];
      expect(drawn()).toMatchObject({ fill: OLD.fill, stroke: OLD.stroke });
      expect(drawn()).not.toHaveProperty('lookFill');
      ana.engine.changeSettings(toStudio);
      sync();
      expect(drawn()).toMatchObject(given(studio.fills.rectangle, studio.ink));
    },
  );

  test('undoing a look leaves the color that someone chose after it', () => {
    const { ana, bruno, sync } = twoPeople([1, 2], box);
    bruno.engine.changeSettings(toMat);
    sync();
    ana.engine.select(['rectangle']);
    ana.engine.setStyle({ fill: CHOSEN });
    sync();
    bruno.engine.undo();
    sync();
    expect(ana.box()).toMatchObject({ fill: CHOSEN, lookFill: null, stroke: studio.ink });
  });

  test.each([[[2, 1]], [[1, 2]]] as [[number, number]][])(
    'undoing the first look of a board and another look: %o',
    (ids) => {
      const { ana, bruno, sync } = twoPeople(ids, oldBox);
      bruno.engine.changeSettings(toMat);
      sync();
      bruno.engine.undo();
      ana.engine.changeSettings(toStudio);
      sync();
      // The old color can win over the one of the look, but nobody chose it.
      expect([OLD.fill, studio.fills.rectangle]).toContain(ana.box().fill);
      ana.engine.changeSettings(toMat);
      sync();
      expect(ana.box()).toMatchObject(given(mat.fills.rectangle, mat.ink));
    },
  );

  test('receiving a look and opening a board write nothing', () => {
    const { ana, bruno, sync } = twoPeople([1, 2], box);
    bruno.engine.changeSettings(toMat);
    sync();
    expect(ana.board.canUndo).toBe(false);
    expect(Y.decodeStateVector(Y.encodeStateVector(ana.doc)).has(1)).toBe(false);
    expect(ana.engine.store.getState().styles).toEqual(bruno.engine.store.getState().styles);
  });
});

describe('the style panel', () => {
  function setup(...elements: CanvasElement[]) {
    stubCanvas({ width: 800, height: 600 });
    const board = new BoardDocument(elements);
    board.changeSettings(toMat);
    render(<CanvasView document={board} readOnly={false} />);
    return board;
  }
  const press = (key: string, init = {}) =>
    act(() => fireEvent.keyDown(document.body, { key, ...init }));
  const openPanel = () => fireEvent.click(screen.getByRole('button', { name: 'Style' }));
  const group = (name: string) => within(screen.getByRole('group', { name }));
  const choose = (name: string, option: string) =>
    fireEvent.click(group(name).getByRole('button', { name: option }));
  const pressed = (name: string) =>
    group(name)
      .getAllByRole('button')
      .filter((button) => button.getAttribute('aria-pressed') === 'true')
      .map((button) => button.getAttribute('aria-label'));

  test('shows no control for the marks, and they do not make a color mixed', () => {
    const shown = { fill: '#ffffff', stroke: '#000000', strokeWidth: 2.2 };
    setup(
      { ...rectangle, ...shown, lookFill: '#ffffff', lookStroke: '#000000' },
      { ...ellipse, ...shown, lookFill: null },
    );
    press('a', { ctrlKey: true });
    openPanel();
    const panel = within(screen.getByRole('region', { name: 'Style' }));
    expect(panel.getAllByRole('group').map((each) => each.querySelector('legend')?.textContent))
      // biome-ignore format: one list
      .toEqual(['Fill', 'Line', 'Thickness', 'Line style', 'Opacity']);
    expect(pressed('Fill')).toEqual(['White']);
    expect(pressed('Thickness')).toEqual(['Thin']);
  });

  test('a color of the panel is chosen, and the thickness is the one of the look', () => {
    const board = setup({ ...oldBox, ...given('#ffffff', mat.ink) });
    press('a', { ctrlKey: true });
    openPanel();
    choose('Fill', 'White');
    choose('Thickness', 'Medium');
    expect(board.elements.get('rectangle')).toMatchObject({
      fill: '#ffffff',
      lookFill: null,
      lookStroke: mat.ink,
      strokeWidth: 4.4,
    });
    expect(pressed('Thickness')).toEqual(['Medium']);
  });

  test('a head turns a line into an arrow without choosing its color', () => {
    const board = setup();
    press('l');
    openPanel();
    choose('Start of the line', 'Dot');
    expect(screen.getByRole('button', { name: 'Arrow', pressed: true })).toBeDefined();
    press('Enter');
    expect([...board.elements.values()].at(-1)).toMatchObject({
      startHead: 'dot',
      stroke: mat.ink,
      lookStroke: mat.ink,
    });
    press('l');
    choose('Line', 'Red');
    choose('Start of the line', 'Dot');
    press('Enter');
    expect([...board.elements.values()].at(-1)).toMatchObject({
      startHead: 'dot',
      stroke: '#dc2626',
      lookStroke: null,
    });
  });
});

test('a look keeps the text of an arrow, and its automatic color is the one of the board', () => {
  const labeled = { ...arrow, text: 'yes', color: '#dc2626', fontSize: 28 };
  for (const name of LOOK_NAMES)
    expect(withLook(labeled, name)).toMatchObject({ text: 'yes', color: '#dc2626', fontSize: 28 });
  const automatic = withLook({ ...arrow, text: 'yes' }, 'chalk') as ArrowElement;
  expect(automatic).not.toHaveProperty('color');
  expect(textColorOf(automatic, chalk.ink)).toBe(chalk.ink);
});

test('a look keeps the text of a shape and its chosen color, and automatic text follows the fill', () => {
  const box = { ...oldBox, text: 'Login', color: '#dc2626', fontSize: 28 };
  for (const name of LOOK_NAMES)
    expect(withLook(box, name)).toMatchObject({ text: 'Login', color: '#dc2626', fontSize: 28 });
  const automatic = { ...oldBox, text: 'Login' };
  const colorIn = (name: LookName) =>
    textColorOf(withLook(automatic, name) as RectangleElement, LOOKS[name].ink);
  // Without a fill, it is the ink of the board. Nothing was written about it.
  expect(colorIn('chalk')).toBe(chalk.ink);
  expect(colorIn('mat')).toBe(readableOn(mat.fills.rectangle));
  expect(withLook(automatic, 'mat')).not.toHaveProperty('color');
});

test('a look leaves a frame as it is', () => {
  for (const name of LOOK_NAMES) expect(withLook(frame, name)).toBe(frame);
  const { ana, bruno, sync } = twoPeople([2, 1], frame, oldBox);
  ana.engine.changeSettings(toMat);
  sync();
  expect(ana.box()).not.toEqual(oldBox);
  expect(bruno.board.elements.get('frame')).toEqual(frame);
});
