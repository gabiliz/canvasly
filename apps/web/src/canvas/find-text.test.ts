import type { CanvasElement } from '@canvasly/shared';
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import * as Y from 'yjs';
import { stubCanvas } from '../test-canvas.ts';
import { arrow, frame, rectangle, sticky, text } from '../test-elements.ts';
import { BoardDocument } from './document.ts';
import { CanvasEngine } from './engine.ts';
import { excerptOf, FOLLOW_INTERVAL, foldText, TextSearch } from './find-text.ts';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  stubCanvas({ width: 800, height: 600 });
});

afterEach(() => vi.useRealTimers());

const note = (id: string, x: number, y: number, words = 'plan') => ({
  ...sticky,
  id,
  x,
  y,
  text: words,
});

function open(elements: CanvasElement[]) {
  const doc = new Y.Doc();
  const board = new BoardDocument(elements, doc);
  const layers = {
    root: document.createElement('div'),
    scene: document.createElement('canvas'),
    overlay: document.createElement('canvas'),
  };
  const engine = new CanvasEngine(board, layers);
  const search = new TextSearch(engine);
  onTestFinished(() => {
    search.destroy();
    engine.destroy();
  });
  const outline = vi.spyOn(engine, 'focusElement');
  const move = vi.spyOn(engine, 'goToElement');
  /** A change by someone else, which arrives through the document. */
  const other = (change: (theirs: BoardDocument) => void) => {
    const theirs = new Y.Doc();
    Y.applyUpdate(theirs, Y.encodeStateAsUpdate(doc));
    change(new BoardDocument([], theirs));
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(theirs), 'other');
    vi.advanceTimersByTime(FOLLOW_INTERVAL);
  };
  const state = () => search.store.getState();
  return { doc, engine, search, outline, move, other, state };
}

describe('folding', () => {
  test.each([
    ['Ação', 'acao'],
    ['ÉCOLE', 'ecole'],
    ['two\n  words', 'two words'],
    // The same letter as one character or as two.
    ['Cafe\u0301', 'cafe'],
  ])('%j is found as %j', (written, looked) => {
    expect(foldText(written)).toBe(looked);
  });

  test('the excerpt is around the match, also after letters with accents', () => {
    expect(excerptOf('A Ação', 'acao')).toBe('A Ação');
    const long = `${'é '.repeat(100)}needle${' x'.repeat(100)}`;
    const excerpt = excerptOf(long, 'NEEDLE');
    expect(excerpt).toContain('needle');
    expect(excerpt.startsWith('…')).toBe(true);
    expect(excerpt.endsWith('…')).toBe(true);
    expect(excerpt.length).toBeLessThan(140);
  });
});

test('looks in texts, notes and code, in the order of the list of elements', () => {
  const { fill: _fill, stroke: _stroke, ...box } = rectangle;
  const code = {
    ...box,
    id: 'code',
    type: 'code',
    x: 600,
    text: 'const acao = 1;',
    fontSize: 16,
    language: 'typescript',
    theme: 'dark',
  } as const;
  const { search, state } = open([
    { ...text, id: 'below', y: 300, text: 'ACAO' },
    code,
    note('first', 0, 0, 'Minha Ação'),
    note('other', 300, 0, 'nothing'),
    rectangle,
  ]);
  search.find('ação');
  expect(state().results).toEqual(['first', 'code', 'below']);
  expect(state().current).toBe('first');
  search.find('   ');
  expect(state()).toMatchObject({ results: [], current: null });
});

test.each([rectangle, arrow])(
  'finds the text of a $type, and forgets it when it goes away',
  (element) => {
    const box = { ...element, text: 'Login' };
    const { search, state, other, outline } = open([box, { ...rectangle, id: 'empty', x: 200 }]);
    search.find('login');
    expect(state().results).toEqual([box.id]);
    expect(outline).toHaveBeenLastCalledWith(box.id);
    other((theirs) => theirs.change([{ ...box, text: '' }]));
    expect(state()).toMatchObject({ results: [], current: null });
    expect(outline).toHaveBeenLastCalledWith(null);
  },
);

test('goes to the next and the previous one, around the end', () => {
  const { search, state } = open([note('a', 0, 0), note('b', 200, 0), note('c', 400, 0)]);
  search.find('plan');
  const visited = [1, 1, 1, -1, -1].map((step) => {
    search.go(step as 1 | -1);
    return state().current;
  });
  expect(visited).toEqual(['b', 'c', 'a', 'c', 'b']);
});

test('does nothing when nothing was found', () => {
  const { search, state } = open([note('a', 0, 0)]);
  search.find('nowhere');
  search.go(1);
  search.go(-1);
  expect(state()).toMatchObject({ results: [], current: null });
});

test('moves the board only when the match is not all in view', () => {
  const { search, outline, move, engine } = open([note('near', 0, 0), note('far', 5000, 0)]);
  const { camera } = engine.store.getState();
  // The board starts in the middle of the two, so this puts the first one in view.
  engine.showView({ x: 50, y: 25, zoom: 1 });
  const before = engine.store.getState().camera;
  expect(before).not.toEqual(camera);
  search.find('plan');
  expect(outline).toHaveBeenLastCalledWith('near');
  expect(move).not.toHaveBeenCalled();
  expect(engine.store.getState().camera).toEqual(before);
  search.go(1);
  expect(move).toHaveBeenLastCalledWith('far');
  expect(engine.store.getState().camera).not.toEqual(before);
});

test('follows what others change, and the next one takes the place of the current one', () => {
  const { search, state, other, outline } = open([note('a', 0, 0), note('b', 200, 0)]);
  search.find('plan');
  other((theirs) => theirs.change([note('c', 400, 0)]));
  expect(state().results).toEqual(['a', 'b', 'c']);
  expect(state().current).toBe('a');

  search.go(1);
  other((theirs) => theirs.change([], ['b']));
  expect(state()).toMatchObject({ results: ['a', 'c'], current: 'c' });
  expect(outline).toHaveBeenLastCalledWith('c');

  // The last one goes, and the first takes its place.
  other((theirs) => theirs.change([note('c', 400, 0, 'changed')]));
  expect(state()).toMatchObject({ results: ['a'], current: 'a' });
  other((theirs) => theirs.change([], ['a']));
  expect(state()).toMatchObject({ results: [], current: null });
  expect(outline).toHaveBeenLastCalledWith(null);
});

test('looks at many changes of others together', () => {
  const { search, state, doc } = open([note('a', 0, 0)]);
  search.find('plan');
  const refreshes = vi.fn();
  search.store.subscribe(refreshes);
  const theirs = new Y.Doc();
  Y.applyUpdate(theirs, Y.encodeStateAsUpdate(doc));
  const board = new BoardDocument([], theirs);
  for (const [index, id] of ['b', 'c', 'd'].entries()) {
    board.change([note(id, 200 * (index + 1), 0)]);
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(theirs), 'other');
  }
  expect(refreshes).not.toHaveBeenCalled();
  vi.advanceTimersByTime(FOLLOW_INTERVAL);
  expect(refreshes).toHaveBeenCalledOnce();
  expect(state().results).toHaveLength(4);
});

test('takes the outline away at the end', () => {
  const { search, outline } = open([note('a', 0, 0)]);
  search.find('plan');
  search.destroy();
  expect(outline).toHaveBeenLastCalledWith(null);
});

test('finds a frame by its name, also by the one that it shows without any', () => {
  const { search, state } = open([frame, { ...frame, id: 'unnamed', x: 900, name: '' }]);
  search.find('login');
  expect(state().results).toEqual(['frame']);
  search.find('frame');
  expect(state().results).toEqual(['unnamed']);
});
