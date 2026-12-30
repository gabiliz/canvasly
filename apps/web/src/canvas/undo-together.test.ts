import {
  type ArrowElement,
  type CanvasElement,
  elementSchema,
  type RectangleElement,
} from '@canvasly/shared';
import { describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import { arrow, elbow, frame, rectangle, sticky } from '../test-elements.ts';
import { BoardDocument } from './document.ts';
import { textOf } from './elements.ts';
import { seededRandom } from './shapes.ts';
import { withStyle } from './styles.ts';
import { isSizedByText, withText } from './text.ts';

/** Undo and redo while others change the same things without having seen it. See ADR 0016. */

const PROPERTIES = Object.keys(rectangle);
const ARROW_PROPERTIES = Object.keys(arrow);
const FRAME_PROPERTIES = Object.keys(frame);

interface Person {
  readonly doc: Y.Doc;
  readonly board: BoardDocument;
}

/** Yjs lets the higher number win when two people write at the same time. */
function people(...clientIds: number[]): Person[] {
  return peopleWith([rectangle, { ...sticky, z: 1 }], clientIds);
}

function peopleWith(elements: CanvasElement[], clientIds: readonly number[]): Person[] {
  const start = new Y.Doc();
  new BoardDocument(elements, start);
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

const propertiesOf = (type: unknown) => {
  if (type === 'frame') return FRAME_PROPERTIES;
  return type === 'arrow' ? ARROW_PROPERTIES : PROPERTIES;
};

/** The properties that each element should have and does not. */
function missing({ doc }: Person): string[] {
  return [...doc.getMap<Y.Map<unknown>>('elements').values()].flatMap((element) =>
    propertiesOf(element.get('type')).filter((key) => key !== 'stroke' && !element.has(key)),
  );
}

const BOTH_ORDERS = [
  { who: 'wins', ids: [20, 10] },
  { who: 'loses', ids: [10, 20] },
];

describe.each(BOTH_ORDERS)('two people at the same time, and Ana $who', ({ ids }) => {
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

/** Every character is as wide as half of the size. */
const measure = (line: string, fontSize: number) => (line.length * fontSize) / 2;
/** The letters of another font. */
const wider = (line: string, fontSize: number) => line.length * fontSize;

describe.each(BOTH_ORDERS)('two people and the text of a shape, and Ana $who', ({ ids }) => {
  const LONG = 'one two three four five six seven eight';

  function meeting(more: Partial<RectangleElement> = {}) {
    const start: RectangleElement = { ...rectangle, ...more };
    const [ana, bruno] = peopleWith([start], ids) as [Person, Person];
    const get = ({ board }: Person) => board.elements.get('rectangle') as RectangleElement;
    /** The same valid board for both, also in the document itself. Returns the shape. */
    const settle = () => {
      meet([ana, bruno]);
      expect(ana.board.elements).toEqual(bruno.board.elements);
      expect(ana.board.settings).toEqual(bruno.board.settings);
      for (const { board, doc } of [ana, bruno]) {
        const saved = Object.values(doc.getMap('elements').toJSON());
        expect(saved).toHaveLength(board.elements.size);
        for (const element of saved) expect(elementSchema.parse(element)).toEqual(element);
        expect(typeof textOf(get({ board, doc }) ?? start)).toBe('string');
      }
      return get(ana);
    };
    const write = (person: Person, text: string) =>
      person.board.change([withText(get(person), text, measure)]);
    const scale = (person: Person, fontSize: number) =>
      person.board.change([withStyle(get(person), { fontSize }, measure)]);
    const resize = (person: Person, size: Partial<RectangleElement>) =>
      person.board.change([{ ...get(person), ...size }]);
    /** As the engine does it. */
    const changeFont = ({ board }: Person) =>
      board.changeSettings(
        { font: 'mono' },
        [...board.elements.values()].map((element) =>
          isSizedByText(element) ? withText(element, textOf(element), wider) : element,
        ),
        (element) => (isSizedByText(element) ? ['width', 'height'] : []),
      );
    return { ana, bruno, changeFont, get, resize, scale, settle, start, write };
  }
  /** How large the shape is, for which size of the text. */
  const sizeOf = ({ width, height, fontSize = 20 }: RectangleElement) => [width, height, fontSize];

  test('both write the first text, and each undoes', () => {
    for (const first of [0, 1]) {
      const { ana, bruno, get, settle, start, write } = meeting();
      write(ana, `Ana ${LONG} ${LONG}`);
      write(bruno, `Bruno ${LONG}`);
      const sizes = [ana, bruno].map((person) => sizeOf(get(person)));
      const both = settle();
      const winner = both.text?.startsWith('Ana') ? 0 : 1;
      expect(sizeOf(both)).toEqual(sizes[winner]);
      const order = first === 0 ? [ana, bruno] : [bruno, ana];
      order[0]?.board.undo();
      const one = settle();
      // Without the text there is nothing that has to fit.
      if (textOf(one) === '') expect(sizeOf(one)).toEqual(sizeOf(start));
      else expect(one).toEqual(both);
      order[1]?.board.undo();
      expect(settle()).toEqual(start);
      order[1]?.board.redo();
      order[0]?.board.redo();
      settle();
    }
  });

  test('one writes while the other resizes, and each undoes', () => {
    for (const first of [0, 1]) {
      const { ana, bruno, resize, settle, start, write } = meeting();
      write(ana, LONG);
      resize(bruno, { width: 60, height: 40 });
      const both = settle();
      expect(both).toMatchObject({ text: LONG, fontSize: 20 });
      const order = first === 0 ? [ana, bruno] : [bruno, ana];
      for (const { board } of order) {
        board.undo();
        expect(settle().fontSize ?? 20).toBe(20);
      }
      expect(settle()).toEqual(start);
    }
  });

  test('a text that is there: one makes it larger while the other resizes the shape', () => {
    for (const first of [0, 1]) {
      const { ana, bruno, get, resize, scale, settle, start } = meeting({
        text: LONG,
        height: 116,
      });
      scale(ana, 36);
      resize(bruno, { width: 300 });
      const sizes = [start, get(ana), get(bruno)].map(sizeOf);
      expect(sizes).toContainEqual(sizeOf(settle()));
      const order = first === 0 ? [ana, bruno] : [bruno, ana];
      for (const step of ['undo', 'redo'] as const)
        for (const { board } of order) {
          board[step]();
          expect(sizes).toContainEqual(sizeOf(settle()));
        }
    }
  });

  test('one clears the text while the other writes', () => {
    const { ana, bruno, settle, start, write } = meeting({ text: 'Before' });
    write(ana, '');
    write(bruno, 'Bruno');
    const both = settle();
    expect(['', 'Bruno']).toContain(both.text);
    ana.board.undo();
    expect(settle().text).toBe(both.text === '' ? 'Before' : 'Bruno');
    bruno.board.undo();
    expect(settle()).toEqual(start);
    ana.board.redo();
    bruno.board.redo();
    settle();
  });

  test('one deletes the shape while the other writes in it, and undoes the deletion', () => {
    const { ana, bruno, settle, start, write } = meeting({ text: 'Before' });
    ana.board.change([], ['rectangle']);
    write(bruno, LONG);
    expect(settle()).toBeUndefined();
    ana.board.undo();
    expect(settle()).toEqual(start);
    // Bruno's step was about a shape that is gone.
    bruno.board.undo();
    settle();
  });

  test('one changes the font of the board while the other writes', () => {
    for (const text of ['', 'Before the font'])
      for (const first of [0, 1]) {
        const { ana, bruno, changeFont, get, settle, start, write } = meeting({ text });
        changeFont(ana);
        write(bruno, LONG);
        const sizes = [start, get(ana), get(bruno)].map(sizeOf);
        const both = settle();
        expect(both.text).toBe(LONG);
        expect(ana.board.settings.font).toBe('mono');
        expect(sizes).toContainEqual(sizeOf(both));
        const order = first === 0 ? [ana, bruno] : [bruno, ana];
        for (const { board } of order) {
          board.undo();
          expect(sizes).toContainEqual(sizeOf(settle()));
        }
        expect(settle()).toEqual(start);
        expect(ana.board.settings.font).toBe('sans');
      }
  });
});

describe.each(BOTH_ORDERS)('two people and the text of an arrow, and Ana $who', ({ ids }) => {
  test('one writes while the other makes the text larger and moves the arrow', () => {
    for (const first of [0, 1]) {
      const start: ArrowElement = { ...arrow, text: 'Before' };
      const [ana, bruno] = peopleWith([start], ids) as [Person, Person];
      const get = ({ board }: Person) => board.elements.get('arrow') as ArrowElement;
      ana.board.change([withText(get(ana), 'yes', measure)]);
      bruno.board.change([withStyle(get(bruno), { fontSize: 36 }, measure)]);
      bruno.board.change([{ ...get(bruno), end: { x: 7, y: 7 } }]);
      meet([ana, bruno]);
      // They belong to different parts of the arrow, so both stay.
      expect(get(ana)).toEqual({ ...start, text: 'yes', fontSize: 36, end: { x: 7, y: 7 } });
      const order = first === 0 ? [ana, bruno] : [bruno, ana];
      order[0]?.board.undo();
      order[1]?.board.undo();
      bruno.board.undo();
      meet([ana, bruno]);
      for (const person of [ana, bruno]) expect(get(person)).toEqual(start);
    }
  });
});

describe.each(BOTH_ORDERS)('two people and the way an arrow goes, and Ana $who', ({ ids }) => {
  const points = [{ x: 40, y: 90 }];
  test.each<[string, Partial<ArrowElement>, Partial<ArrowElement>]>([
    ['an arrow without any', {}, { bend: 0, points }],
    ['a curved arrow', { bend: 0.25 }, { bend: 0, points }],
    ['one that had right angles', { route: null, bend: 0 }, { bend: 0, points }],
    ['a simple curve, chosen in the panel', {}, { bend: 0.25, route: null }],
  ])('one chooses right angles while the other bends it: %s', (_, more, bent) => {
    for (const first of [0, 1]) {
      const start: ArrowElement = { ...arrow, ...more };
      const both = peopleWith([start], ids) as [Person, Person];
      const [ana, bruno] = both;
      /** The same valid arrow for everyone, also in the document. */
      const settle = () => {
        meet(both);
        const [mine, theirs] = both.map(({ board }) => board.elements.get('arrow') as ArrowElement);
        expect(mine).toEqual(theirs);
        for (const { doc } of both) {
          const saved = doc.getMap('elements').toJSON().arrow;
          expect(elementSchema.parse(saved)).toEqual(saved);
        }
        return mine as ArrowElement;
      };
      ana.board.change([withStyle(start, { route: 'elbow' }, measure)]);
      bruno.board.change([{ ...start, ...bent }]);
      const chosen = settle();
      expect(chosen).toMatchObject({ bend: bent.bend, ...(bent.points && { points }) });
      if (bent.route === undefined) expect(chosen.route).toBe('elbow');
      const order = first === 0 ? [ana, bruno] : [bruno, ana];
      for (const { board } of order) {
        board.undo();
        settle();
      }
      expect(settle()).toEqual(start);
      for (const { board } of order) {
        board.redo();
        settle();
      }
    }
  });
});

/** The size of a shape for a size of its text, as the ones in this file have it. */
const sizeFor = (fontSize: number) => ({ width: 5 * fontSize, height: 2.5 * fontSize });
const resized = (fontSize: number) => ({ ...sizeFor(fontSize), fontSize });

test.each([
  ['with shapes', [rectangle, { ...sticky, z: 1 }], 100],
  // With the shapes too, they would seldom do something to the same arrow.
  ['with an arrow', [elbow], 40],
  ['with a frame', [frame, { ...rectangle, z: 1, frameId: 'frame' }], 40],
] as [string, CanvasElement[], number][])(
  'three people do things at random %s, and no element loses a property',
  (_, start, rounds) => {
    const hasArrow = start.includes(elbow);
    const hasFrame = start.includes(frame);
    // The seeds are fixed, so a failure is always the same one. Without the fix, 7, 11, 34, 72 and 84
    // fail with shapes, and 4, 10, 15, 18, 30, 33 and 38 with an arrow.
    // There are few rounds because the machine that runs the tests on GitHub can be nine times slower.
    for (let seed = 1; seed <= rounds; seed++) {
      const random = seededRandom(seed);
      const pick = (count: number) => Math.floor(random() * count);
      const color = () => `#00000${pick(9)}`;
      const everyone = peopleWith(start, [pick(1e9), pick(1e9), pick(1e9)]);
      const check = () => {
        expect(everyone.flatMap(missing), `seed ${seed}`).toEqual([]);
        for (const { doc } of everyone)
          expect(doc.getMap('settings').has('background'), `seed ${seed}`).toBe(true);
        // Nobody has the size that one person gave a shape with the size of the text of another.
        for (const { board } of everyone)
          for (const element of board.elements.values())
            if (element.type === 'rectangle' && textOf(element) !== '')
              expect(element, `seed ${seed}`).toMatchObject(sizeFor(element.fontSize ?? 20));
      };
      for (let turn = 0; turn < 35; turn++) {
        const index = pick(3);
        const person = everyone[index] as Person;
        const { board } = person;
        const elements = [...board.elements.values()];
        const element = elements[pick(elements.length)];
        const change = (more: object) =>
          element && board.change([{ ...element, ...more } as CanvasElement]);
        const isWritten = element?.type === 'rectangle' && textOf(element) !== '';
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
          () => change({ text: `${turn}` }),
          () => change({ text: '' }),
          () => isWritten && change(resized(1 + pick(50))),
          () => board.undo(),
          () => board.redo(),
          () => send(person, everyone[(index + 1 + pick(2)) % 3] as Person),
        ];
        const forArrows = [
          () => change({ route: 'elbow' }),
          () => change({ route: null, bend: pick(4) / 4, points: [] }),
          () => change({ bend: 0, points: [{ x: pick(100), y: pick(100) }] }),
          () => change({ end: { x: pick(100), y: pick(100) } }),
          () => element && board.change([], [element.id]),
          () => board.undo(),
          () => board.redo(),
          () => send(person, everyone[(index + 1 + pick(2)) % 3] as Person),
        ];
        const forFrames = [
          // As the engine moves a frame: with everything that is in it.
          () => {
            const by = pick(50);
            board.change(
              elements
                .filter(({ id, frameId }) => id === 'frame' || frameId === 'frame')
                .map((each) => ({ ...each, x: (each as { x: number }).x + by }) as CanvasElement),
            );
          },
          () => element?.id !== 'frame' && change({ x: pick(900), frameId: 'frame' }),
          () => element?.id !== 'frame' && change({ x: pick(900), frameId: null }),
          () => element?.id === 'frame' && change({ name: `${turn}`, width: 100 + pick(300) }),
          () => board.change([], ['frame']),
          () => element && board.change([], [element.id]),
          () => board.change([{ ...rectangle, id: `${seed}-${turn}`, frameId: 'frame' }]),
          () => board.undo(),
          () => board.redo(),
          () => send(person, everyone[(index + 1 + pick(2)) % 3] as Person),
        ];
        const choices = hasFrame ? forFrames : hasArrow ? forArrows : actions;
        choices[pick(choices.length)]?.();
        check();
      }
      meet(everyone);
      check();
      const [first, ...others] = everyone.map(({ doc }) => doc.getMap('elements').toJSON());
      for (const other of others) expect(other, `seed ${seed}`).toEqual(first);
      for (const element of Object.values(first ?? {}))
        expect(elementSchema.safeParse(element).success, `seed ${seed}`).toBe(true);
    }
  },
  20_000,
);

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
