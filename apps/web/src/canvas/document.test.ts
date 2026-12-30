import type { ArrowElement } from '@canvasly/shared';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import * as Y from 'yjs';
import { z } from 'zod';
import { arrow, elbow, rectangle, sticky } from '../test-elements.ts';
import { resolveArrow } from './bindings.ts';
import { BoardDocument } from './document.ts';
import { shapeBounds } from './elements.ts';

test('each change is one undo step, however many elements it has', () => {
  const document = new BoardDocument([rectangle]);
  expect(document.canUndo).toBe(false);

  document.change([{ ...rectangle, x: 10 }, sticky]);
  document.change([{ ...rectangle, x: 20 }]);
  document.undo();
  expect(document.elements.get('rectangle')).toEqual({ ...rectangle, x: 10 });
  document.undo();
  expect([...document.elements.values()]).toEqual([rectangle]);
  expect(document.canUndo).toBe(false);

  document.redo();
  document.redo();
  expect(document.elements.get('rectangle')).toEqual({ ...rectangle, x: 20 });
  expect(document.elements.get('sticky')).toEqual(sticky);
});

test('undo brings back a deleted element with all its properties', () => {
  const document = new BoardDocument([arrow]);
  document.change([], ['arrow']);
  expect(document.elements.size).toBe(0);
  document.undo();
  expect(document.elements.get('arrow')).toEqual(arrow);
});

test('a change that changes nothing is not a step', () => {
  const document = new BoardDocument([arrow]);
  const listener = vi.fn();
  document.subscribe(listener);
  document.change([{ ...arrow, start: { ...arrow.start } }]);
  expect(listener).not.toHaveBeenCalled();
  expect(document.canUndo).toBe(false);
});

describe('with other people', () => {
  /** Two documents that get each other's changes, as if through the server. */
  function pair() {
    const docs = [new Y.Doc(), new Y.Doc()] as const;
    const [mine, theirs] = docs;
    mine.on('update', (update, origin) => origin !== 'net' && Y.applyUpdate(theirs, update, 'net'));
    theirs.on('update', (update, origin) => origin !== 'net' && Y.applyUpdate(mine, update, 'net'));
    return {
      doc: theirs,
      mine: new BoardDocument([rectangle], mine),
      theirs: new BoardDocument([], theirs),
    };
  }

  test('starts with what the given document has', () => {
    const { doc } = pair();
    expect([...new BoardDocument([], doc).elements.values()]).toEqual([rectangle]);
  });

  test('undo keeps what someone else did to the same element', () => {
    const { mine, theirs } = pair();
    mine.change([{ ...rectangle, x: 10 }]);
    theirs.change([{ ...rectangle, x: 10, fill: '#ff0000' }]);
    mine.undo();
    expect(mine.elements.get('rectangle')).toEqual({ ...rectangle, fill: '#ff0000' });
    expect(theirs.canUndo).toBe(true);
  });

  test('undo skips a property that someone else changed afterwards', () => {
    const { mine, theirs } = pair();
    mine.change([{ ...rectangle, x: 10, y: 10 }]);
    theirs.change([{ ...rectangle, x: 99, y: 10 }]);
    mine.undo();
    expect(mine.elements.get('rectangle')).toEqual({ ...rectangle, x: 99, y: 0 });
  });

  test('undoing a move does not bring back an element that someone else deleted', () => {
    const { mine, theirs } = pair();
    mine.change([{ ...rectangle, x: 10 }]);
    theirs.change([], ['rectangle']);
    const canUndo: boolean[] = [];
    mine.subscribe(() => canUndo.push(mine.canUndo));
    mine.undo();
    expect(mine.elements.size).toBe(0);
    expect(canUndo.at(-1)).toBe(false);
  });

  test('a value that only another version knows stays unknown after I change the element', () => {
    const { doc, mine, theirs } = pair();
    mine.change([sticky]);
    const map = doc.getMap<Y.Map<unknown>>('elements').get('sticky');
    map?.set('fontSize', 'big');
    map?.set('opacity', 0);
    expect(mine.elements.get('sticky')).toEqual(sticky);
    mine.change([{ ...sticky, x: 10 }]);
    expect(mine.elements.get('sticky')).toEqual({ ...sticky, x: 10 });
    // It is only not used. The other version still has it.
    expect(map?.toJSON()).toMatchObject({ x: 10, fontSize: 'big', opacity: 0 });
    mine.undo();
    mine.redo();
    mine.change([{ ...sticky, x: 20 }]);
    expect(mine.elements.get('sticky')).toEqual({ ...sticky, x: 20 });
    expect(theirs.elements.get('sticky')).toEqual({ ...sticky, x: 20 });

    map?.set('fontSize', 36);
    map?.set('opacity', 0.5);
    mine.change([{ ...sticky, x: 30, fontSize: 36, opacity: 0.5 }]);
    expect(mine.elements.get('sticky')).toEqual({ ...sticky, x: 30, fontSize: 36, opacity: 0.5 });
  });

  test('ignores invalid elements, and removes one that becomes invalid', () => {
    const { doc, mine } = pair();
    const map = doc.getMap<unknown>('elements');
    const listener = vi.fn();
    mine.subscribe(listener);
    map.set('text', 'not a map');
    map.set('empty', new Y.Map());
    map.set('other', new Y.Map(Object.entries(rectangle)));
    expect(listener).not.toHaveBeenCalled();
    expect([...mine.elements.keys()]).toEqual(['rectangle']);

    (map.get('rectangle') as Y.Map<unknown>).set('width', 'wide');
    expect(listener).toHaveBeenLastCalledWith({ changed: [], removed: ['rectangle'] });
    (map.get('rectangle') as Y.Map<unknown>).set('width', 80);
    expect(mine.elements.get('rectangle')).toEqual({ ...rectangle, width: 80 });
  });
});

test.each([
  [10, 20],
  [20, 10],
])('the sizes of a note and of its text come from the same person: %i and %i', (...ids) => {
  const start = new Y.Doc();
  new BoardDocument([sticky], start);
  const docs = ids.map((clientId) => {
    const doc = new Y.Doc();
    doc.clientID = clientId;
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(start));
    return doc;
  }) as [Y.Doc, Y.Doc];
  const [ana, bruno] = docs.map((doc) => new BoardDocument([], doc)) as [
    BoardDocument,
    BoardDocument,
  ];
  // At the same time, Ana makes the text larger and Bruno makes the note smaller.
  const large = { ...sticky, fontSize: 36, height: 437 };
  const small = { ...sticky, width: 90 };
  ana.change([large]);
  bruno.change([small]);
  Y.applyUpdate(docs[1], Y.encodeStateAsUpdate(docs[0]));
  Y.applyUpdate(docs[0], Y.encodeStateAsUpdate(docs[1]));

  expect(ana.elements).toEqual(bruno.elements);
  // A note from before there was a choice gets the size that its text has.
  expect(ana.elements.get('sticky')).toEqual(ids[0] === 20 ? large : { ...small, fontSize: 20 });
  // Moving it is something else.
  bruno.change([{ ...(bruno.elements.get('sticky') as typeof sticky), x: 5 }]);
  expect(docs[1].getMap<Y.Map<unknown>>('elements').get('sticky')?.get('x')).toBe(5);
});

test('settings are shared and can be undone, and values that make no sense do not count', () => {
  const doc = new Y.Doc();
  const document = new BoardDocument([], doc);
  document.changeSettings({ background: '#1d4ed8', grid: true });
  expect(new BoardDocument([], doc).settings).toEqual(document.settings);

  doc.getMap('settings').set('background', 'url(https://example.com)');
  doc.getMap('settings').set('grid', 1);
  expect(document.settings).toMatchObject({ background: 'auto', gridColor: 'auto', grid: false });
  document.undo();
  expect(document.canUndo).toBe(false);
});

describe('the first settings', () => {
  const look = { look: 'studio', background: '#fbfcfb', grid: true } as const;

  test('are not a step to undo, and undo goes back to them', () => {
    for (const start of [
      () => new BoardDocument([rectangle], undefined, look),
      () => {
        const document = new BoardDocument();
        document.startWith(look);
        return document;
      },
    ]) {
      const document = start();
      expect(document.settings).toMatchObject(look);
      expect(document.canUndo).toBe(false);
      document.changeSettings({ background: '#000000' });
      document.undo();
      document.undo();
      expect(document.settings).toMatchObject(look);
      expect(document.canUndo).toBe(false);
    }
  });

  test('are only for a board with nothing in it', () => {
    const fill: ((doc: Y.Doc) => void)[] = [
      (doc) => doc.getMap('settings').set('grid', false),
      (doc) => doc.getMap('settings').set('from a newer version', 1),
      (doc) => doc.getMap('elements').set('from a newer version', 'anything'),
      (doc) => new BoardDocument([rectangle], doc),
    ];
    for (const change of fill) {
      const doc = new Y.Doc();
      change(doc);
      const before = doc.getMap('settings').toJSON();
      new BoardDocument([], doc).startWith(look);
      expect(doc.getMap('settings').toJSON()).toEqual(before);
    }
  });
});

test('a tab from before right angles shows the arrow in its place, and does not take them away', async () => {
  vi.resetModules();
  vi.doMock('@canvasly/shared', async (original) => {
    const shared = await original<typeof import('@canvasly/shared')>();
    const schemas = shared.elementSchema.options.map((schema) => {
      const { route, ...older } = schema.unwrap().shape as z.ZodRawShape;
      return route ? z.object(older) : schema;
    });
    return { ...shared, elementSchema: z.union(schemas) };
  });
  onTestFinished(() => {
    vi.doUnmock('@canvasly/shared');
    vi.resetModules();
  });
  const { BoardDocument: OldDocument } = await import('./document.ts');
  const from = { ...rectangle, id: 'from' };
  const to = { ...rectangle, id: 'to', x: 300, y: 200 };
  const doc = new Y.Doc();
  const board = new BoardDocument([from, to, { ...elbow, bend: 0.25 }], doc);
  const old = new OldDocument([], doc);
  const shown = () => old.elements.get('elbow') as ArrowElement;
  const { route: _route, ...before } = elbow;
  expect(shown()).toEqual({ ...before, bend: 0.25 });
  // A curve between the same two shapes.
  const drawn = resolveArrow(shown(), (id) => old.elements.get(id));
  expect(shapeBounds(drawn).minX).toBeGreaterThan(0);
  expect(shapeBounds(drawn).maxX).toBeLessThan(400);

  old.change([{ ...shown(), stroke: '#ff0000' }]);
  old.change([{ ...from, x: -50 }]);
  old.change([{ ...shown(), endBinding: null, end: { x: 9, y: 9 } }]);
  expect(board.elements.get('elbow')).toEqual({
    ...elbow,
    bend: 0.25,
    stroke: '#ff0000',
    endBinding: null,
    end: { x: 9, y: 9 },
  });
});
