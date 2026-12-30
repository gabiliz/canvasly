import { describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import { BoardDocument } from '../canvas/document.ts';
import { rectangle, sticky } from '../test-elements.ts';
import { splitUpdate } from './split-update.ts';

const MAX = 2_000;

function clientOf(id: number, updates: readonly Uint8Array[] = []): Y.Doc {
  const doc = new Y.Doc();
  doc.clientID = id;
  for (const update of updates) Y.applyUpdate(doc, update);
  return doc;
}

/** Applies them one by one, and none of them has to wait for another one. */
function applyEach(target: Y.Doc, parts: readonly Uint8Array[]): void {
  for (const part of parts) {
    Y.applyUpdate(target, part);
    expect(target.store.pendingStructs).toBeNull();
    expect(target.store.pendingDs).toBeNull();
  }
}

/** Everything in a document, also what was deleted. */
function expectSame(a: Y.Doc, b: Y.Doc): void {
  expect(a.getMap('elements').toJSON()).toEqual(b.getMap('elements').toJSON());
  expect(Y.equalSnapshots(Y.snapshot(a), Y.snapshot(b))).toBe(true);
}

/** A generator with a seed, so that a failure can be repeated. */
function random(seed: number): (limit: number) => number {
  let state = seed;
  return (limit) => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31;
    return Math.floor((state / 2 ** 31) * limit);
  };
}

test('one that fits stays in one part', () => {
  const doc = clientOf(1);
  doc.getMap('elements').set('a', 1);
  const parts = splitUpdate(Y.encodeStateAsUpdate(doc), MAX);
  expect(parts).toHaveLength(1);
  applyEach(clientOf(2), parts);
});

test('a board arrives the same, with what was changed and deleted', () => {
  const doc = clientOf(1);
  const board = new BoardDocument([], doc);
  board.change(Array.from({ length: 200 }, (_, index) => ({ ...rectangle, id: `${index}` })));
  board.change([{ ...sticky, id: 'note', text: 'ação 🎨' }], ['3', '4', '150']);
  board.change([{ ...rectangle, id: '7', x: 99 }]);
  board.undo();
  const parts = splitUpdate(Y.encodeStateAsUpdate(doc), MAX);
  expect(parts.length).toBeGreaterThan(10);
  expect(Math.max(...parts.map(({ length }) => length))).toBeLessThanOrEqual(MAX);
  const target = clientOf(2);
  const theirs = new BoardDocument([], target);
  applyEach(target, parts);
  expectSame(target, doc);
  // An element can be cut in two, and is there once it is complete.
  expect(new Map(theirs.elements)).toEqual(new Map(board.elements));
});

test('a change that is larger than a part goes alone', () => {
  const doc = clientOf(1);
  const elements = doc.getMap('elements');
  elements.set('before', 1);
  elements.set('large', 'a'.repeat(MAX * 2));
  elements.set('after', 2);
  const parts = splitUpdate(Y.encodeStateAsUpdate(doc), MAX);
  expect(parts.map(({ length }) => length > MAX)).toEqual([false, true, false]);
  const target = clientOf(2);
  applyEach(target, parts);
  expectSame(target, doc);
});

test('what is missing in the middle can still arrive later', () => {
  const doc = clientOf(1);
  const updates: Uint8Array[] = [];
  doc.on('update', (update: Uint8Array) => updates.push(update));
  for (const key of ['a', 'b', 'c']) doc.getMap('elements').set(key, key);
  const [first, second, third] = updates as [Uint8Array, Uint8Array, Uint8Array];
  const target = clientOf(2);
  for (const part of splitUpdate(Y.mergeUpdates([first, third]), MAX)) Y.applyUpdate(target, part);
  expect(target.getMap('elements').toJSON()).toEqual({ a: 'a' });
  Y.applyUpdate(target, second);
  expectSame(target, doc);
});

describe('changes of several clients that depend on each other', () => {
  test.each(Array.from({ length: 30 }, (_, seed) => seed + 1))('at random, %d', (seed) => {
    const pick = random(seed);
    const server = clientOf(1_000);
    server.getMap('elements').set('0', new Y.Map([['x', 0]]));
    const base = Y.encodeStateAsUpdate(server);
    // In both orders of their ids.
    const docs = [5, 9, 2].map((id) => clientOf(id, [base]));
    for (let step = 0; step < 400; step++) {
      const doc = docs[pick(docs.length)] as Y.Doc;
      const elements = doc.getMap('elements');
      const element = elements.get(`${pick(12)}`);
      const action = pick(10);
      if (action === 0) elements.delete(`${pick(12)}`);
      else if (action < 3 || !(element instanceof Y.Map))
        elements.set(`${pick(12)}`, new Y.Map([['x', step]]));
      else element.set(['x', 'y', 'text'][pick(3)] as string, 'a'.repeat(pick(60)));
      const from = docs[pick(docs.length)] as Y.Doc;
      if (pick(4) === 0) Y.applyUpdate(doc, Y.encodeStateAsUpdate(from, Y.encodeStateVector(doc)));
    }
    const [mine, ...others] = docs as [Y.Doc, ...Y.Doc[]];
    for (const other of others) Y.applyUpdate(mine, Y.encodeStateAsUpdate(other));
    const parts = splitUpdate(Y.encodeStateAsUpdate(mine, Y.encodeStateVector(server)), 300);
    expect(parts.length).toBeGreaterThan(5);
    applyEach(server, parts);
    expectSame(server, mine);
  });
});
