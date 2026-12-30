import { describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import { arrow, rectangle, sticky } from '../test-elements.ts';
import { BoardDocument } from './document.ts';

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
