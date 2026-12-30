import type { CanvasElement } from '@canvasly/shared';
import { describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import { rectangle, sticky } from '../test-elements.ts';
import { BoardDocument } from './document.ts';
import { seededRandom } from './shapes.ts';

/** Undo and redo while others change the same things without having seen it. See ADR 0016. */

const PROPERTIES = Object.keys(rectangle);

interface Person {
  readonly doc: Y.Doc;
  readonly board: BoardDocument;
}

/** Yjs lets the higher number win when two people write at the same time. */
function people(...clientIds: number[]): Person[] {
  const start = new Y.Doc();
  new BoardDocument([rectangle, { ...sticky, z: 1 }], start);
  start.getMap('settings').set('background', '#000001');
  return clientIds.map((clientId) => {
    const doc = new Y.Doc();
    doc.clientID = clientId;
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(start));
    return { doc, board: new BoardDocument([], doc) };
  });
}

const send = (from: Person, to: Person) =>
  Y.applyUpdate(to.doc, Y.encodeStateAsUpdate(from.doc), 'net');

/** Until everyone has everything. */
function meet(everyone: readonly Person[]): void {
  for (let round = 0; round < 2; round++)
    for (const from of everyone) for (const to of everyone) if (from !== to) send(from, to);
}

const move = ({ board }: Person, x: number) => {
  const element = board.elements.get('rectangle');
  if (element?.type === 'rectangle') board.change([{ ...element, x }]);
};

/** The properties that each element should have and does not. */
function missing({ doc }: Person): string[] {
  return [...doc.getMap<Y.Map<unknown>>('elements').values()].flatMap((element) =>
    PROPERTIES.filter((key) => key !== 'stroke' && !element.has(key)),
  );
}

describe.each([
  { who: 'wins', ids: [20, 10] },
  { who: 'loses', ids: [10, 20] },
])('two people at the same time, and Ana $who', ({ ids }) => {
  function meeting() {
    const [ana, bruno] = people(...ids) as [Person, Person];
    const both = [ana, bruno];
    const sync = () => meet(both);
    /** The same for both, and nothing is missing. */
    const x = () => {
      sync();
      expect(both.flatMap(missing)).toEqual([]);
      expect(ana.board.elements).toEqual(bruno.board.elements);
      const element = ana.board.elements.get('rectangle') as { x: number } | undefined;
      return element?.x;
    };
    return { ana, bruno, sync, x };
  }

  test('both move an element, and Ana undoes and redoes', () => {
    const { ana, bruno, x } = meeting();
    move(ana, 5);
    move(bruno, 7);
    const winner = x();
    ana.board.undo();
    // What was there before Ana, or the change of Bruno when it is the one that counted.
    expect(x()).toBe(winner === 5 ? 0 : 7);
    ana.board.redo();
    expect(x()).toBe(winner);
  });

  test('both undo, in either order', () => {
    for (const order of [0, 1]) {
      const { ana, bruno, x } = meeting();
      move(ana, 5);
      move(bruno, 7);
      x();
      const [first, second] = order === 0 ? [ana, bruno] : [bruno, ana];
      first.board.undo();
      x();
      second.board.undo();
      expect(x()).toBe(0);
    }
  });

  test('both undo without seeing it', () => {
    const { ana, bruno, x } = meeting();
    move(ana, 5);
    move(bruno, 7);
    x();
    ana.board.undo();
    bruno.board.undo();
    expect(x()).toBe(0);
  });

  test('two steps back and forward again', () => {
    const { ana, bruno, x } = meeting();
    move(ana, 5);
    move(ana, 6);
    move(bruno, 7);
    const winner = x();
    ana.board.undo();
    expect(x()).toBe(winner === 6 ? 5 : 7);
    ana.board.undo();
    expect(x()).toBe(winner === 6 ? 0 : 7);
    expect(ana.board.canUndo).toBe(false);
    ana.board.redo();
    ana.board.redo();
    expect(x()).toBe(winner);
  });

  test('Ana deletes what Bruno moves, and undoes it', () => {
    const { ana, bruno, x } = meeting();
    ana.board.change([], ['rectangle']);
    move(bruno, 7);
    expect(x()).toBeUndefined();
    ana.board.undo();
    expect(x()).toBe(0);
    expect(ana.board.elements.get('rectangle')).toEqual(rectangle);
    ana.board.redo();
    expect(x()).toBeUndefined();
    ana.board.undo();
    expect(x()).toBe(0);
  });

  test('Bruno comes back after a long time without a connection', () => {
    const { ana, bruno, x } = meeting();
    for (const to of [1, 2, 3]) move(bruno, to);
    bruno.board.undo();
    move(ana, 5);
    ana.board.change([], ['rectangle']);
    ana.board.undo();
    move(ana, 6);
    x();
    while (ana.board.canUndo) ana.board.undo();
    x();
    while (bruno.board.canUndo) bruno.board.undo();
    expect(x()).toBeDefined();
  });

  test('a change that Bruno made after seeing the one of Ana stays', () => {
    const { ana, bruno, x } = meeting();
    move(ana, 5);
    x();
    move(bruno, 7);
    x();
    ana.board.undo();
    expect(x()).toBe(7);
    ana.board.redo();
    expect(x()).toBe(7);
  });

  test('the settings of the board', () => {
    const { ana, bruno, sync } = meeting();
    ana.board.changeSettings({ background: '#00000a' });
    bruno.board.changeSettings({ background: '#00000b' });
    sync();
    const anaWon = ana.board.settings.background === '#00000a';
    ana.board.undo();
    sync();
    for (const { board } of [ana, bruno])
      expect(board.settings.background).toBe(anaWon ? '#000001' : '#00000b');
  });

  test('a property that was not there before the step goes away again', () => {
    const { ana, bruno, sync } = meeting();
    const element = ana.board.elements.get('rectangle') as typeof rectangle;
    ana.board.change([{ ...element, strokeWidth: 4 }]);
    sync();
    ana.board.undo();
    sync();
    expect(bruno.board.elements.get('rectangle')).toEqual(rectangle);
  });
});

test('three people do things at random, and no element loses a property', () => {
  // The seeds are fixed, so a failure is always the same one. Without the fix, 30, 47 and 56 fail.
  // There are few rounds because the machine that runs the tests on GitHub can be nine times slower.
  for (let seed = 1; seed <= 60; seed++) {
    const random = seededRandom(seed);
    const pick = (count: number) => Math.floor(random() * count);
    const color = () => `#00000${pick(9)}`;
    const everyone = people(pick(1e9), pick(1e9), pick(1e9));
    const check = () => {
      expect(everyone.flatMap(missing), `seed ${seed}`).toEqual([]);
      for (const { doc } of everyone)
        expect(doc.getMap('settings').has('background'), `seed ${seed}`).toBe(true);
    };
    for (let turn = 0; turn < 25; turn++) {
      const index = pick(3);
      const person = everyone[index] as Person;
      const { board } = person;
      const elements = [...board.elements.values()];
      const element = elements[pick(elements.length)];
      const change = (more: object) =>
        element && board.change([{ ...element, ...more } as CanvasElement]);
      const actions = [
        () => change({ x: pick(100) }),
        () => change({ x: pick(100), y: pick(100) }),
        () => change({ x: pick(100), fill: color() }),
        () => element && board.change([], [element.id]),
        () => board.change([{ ...rectangle, id: `${seed}-${turn}` }]),
        () =>
          board.changeSettings(
            { background: color() },
            elements.map((each) => ({ ...each, fill: color() }) as CanvasElement),
          ),
        () => board.undo(),
        () => board.redo(),
        () => send(person, everyone[(index + 1 + pick(2)) % 3] as Person),
      ];
      actions[pick(actions.length)]?.();
      check();
    }
    meet(everyone);
    check();
    const [first, ...others] = everyone.map(({ doc }) => doc.getMap('elements').toJSON());
    for (const other of others) expect(other, `seed ${seed}`).toEqual(first);
  }
}, 20_000);

/**
 * These parts of Yjs are not in its documentation. If one fails after an update, read ADR 0016
 * before changing the test.
 */
describe('what the undo of a board needs from Yjs', () => {
  test('a step says what it deleted and added, and keeps the old values', () => {
    const doc = new Y.Doc();
    const map = doc.getMap('map');
    map.set('key', 'before');
    const history = new Y.UndoManager([map], { captureTimeout: 0 });
    map.set('key', 'after');

    const [step] = history.undoStack;
    if (!step) throw new Error('Yjs did not keep the step');
    const deleted: unknown[] = [];
    doc.transact((transaction) =>
      Y.iterateDeletedStructs(transaction, step.deletions, (item) => {
        if (!(item instanceof Y.Item)) return;
        expect(item.parent).toBe(map);
        expect(Y.isDeleted(step.insertions, item.id)).toBe(false);
        deleted.push([item.parentSub, item.content.getContent()]);
      }),
    );
    expect(deleted).toEqual([['key', ['before']]]);
  });

  test('more can be written in the step that is being undone, or redone', () => {
    const doc = new Y.Doc();
    const map = doc.getMap('map');
    const history = new Y.UndoManager([map], { captureTimeout: 0 });
    map.set('key', 1);
    const step = (action: 'undo' | 'redo', flag: 'undoing' | 'redoing', value: string) => {
      doc.transact(() => {
        history[action]();
        map.set('more', value);
        history[flag] = true;
      }, history);
      history[flag] = false;
    };

    step('undo', 'undoing', 'undone');
    expect([history.undoStack.length, history.redoStack.length]).toEqual([0, 1]);
    expect(map.toJSON()).toEqual({ more: 'undone' });
    step('redo', 'redoing', 'redone');
    expect([history.undoStack.length, history.redoStack.length]).toEqual([1, 0]);
    expect(map.toJSON()).toEqual({ key: 1, more: 'redone' });
    history.undo();
    expect(map.toJSON()).toEqual({ more: 'undone' });
  });

  test('without filling in, the value is lost, which is why the board does it', () => {
    const [ana, bruno] = [new Y.Doc(), new Y.Doc()];
    [ana.clientID, bruno.clientID] = [20, 10];
    ana.getMap('map').set('key', 'before');
    Y.applyUpdate(bruno, Y.encodeStateAsUpdate(ana));
    const history = new Y.UndoManager([ana.getMap('map')], { captureTimeout: 0 });
    ana.getMap('map').set('key', 'Ana');
    bruno.getMap('map').set('key', 'Bruno');
    Y.applyUpdate(ana, Y.encodeStateAsUpdate(bruno), 'net');
    history.undo();
    expect(ana.getMap('map').has('key')).toBe(false);
  });
});
