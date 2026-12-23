/** Documents: they converge, they survive, and nothing is lost on the way. */
import { ELEMENTS_MAP } from '@canvasly/shared';
import { afterAll, beforeAll, expect, test } from 'vitest';
import * as Y from 'yjs';
import type { Deps } from '../../src/deps.ts';
import { compactBoard, loadBoard } from '../../src/realtime/storage.ts';
import { type Stack, startStack } from '../stack.ts';
import {
  connect,
  createBoard,
  createUser,
  eventually,
  type Instance,
  open,
  startInstance,
  type TestUser,
  wait,
} from './client.ts';

let stack: Stack;
let one: Instance;
let two: Instance;
let user: TestUser;
beforeAll(async () => {
  stack = await startStack();
  [one, two] = await Promise.all([startInstance(stack), startInstance(stack)]);
  user = await createUser(one.deps);
});
afterAll(() => stack.stop());

const EMPTY = Y.encodeStateAsUpdate(new Y.Doc());

/** The elements in the database, without any server memory. */
async function storedElements({ db }: Deps, boardId: string) {
  const doc = new Y.Doc();
  for (const update of (await loadBoard(db, boardId)).updates) Y.applyUpdate(doc, update);
  return doc.getMap(ELEMENTS_MAP).toJSON();
}

function updateWith(key: string): Uint8Array<ArrayBuffer> {
  const doc = new Y.Doc();
  doc.getMap(ELEMENTS_MAP).set(key, true);
  return new Uint8Array(Y.encodeStateAsUpdate(doc));
}

async function whileBroken(table: string, run: () => Promise<void>) {
  await one.deps.db.$executeRawUnsafe(`ALTER TABLE "${table}" RENAME TO "Broken"`);
  try {
    await run();
  } finally {
    await one.deps.db.$executeRawUnsafe(`ALTER TABLE "Broken" RENAME TO "${table}"`);
  }
}

test('clients on two instances converge, with concurrent edits', async () => {
  const boardId = await createBoard(one.deps, user);
  const [a, b, c] = await Promise.all([
    open(one, boardId, user),
    open(two, boardId, user),
    open(one, boardId.toUpperCase(), user),
  ]);
  const shared = new Y.Map([['color', 'red']]);
  a.elements.set('shared', shared);
  await eventually(() => expect(b.elements.toJSON()).toEqual({ shared: { color: 'red' } }));

  // The same key at the same time, before either side sees the other.
  shared.set('color', 'blue');
  (b.elements.get('shared') as Y.Map<unknown>).set('color', 'green');
  for (let index = 0; index < 20; index += 1) {
    a.elements.set(`a${index}`, index);
    b.elements.set(`b${index}`, index);
  }
  b.elements.delete('b0');
  await eventually(() => {
    expect(a.elements.size).toBe(40);
    expect(b.elements.toJSON()).toEqual(a.elements.toJSON());
    expect(c.elements.toJSON()).toEqual(a.elements.toJSON());
  });
});

test('a client gets changes made just before, on another instance, that are not stored yet', async () => {
  const boardId = await createBoard(one.deps, user);
  const a = await open(one, boardId, user);
  a.elements.set('early', 1);
  const b = await open(two, boardId, user);
  await eventually(() => expect(b.elements.toJSON()).toEqual({ early: 1 }));
});

test('changes lost by Redis arrive when it reconnects, in both directions', async () => {
  const boardId = await createBoard(one.deps, user);
  const [a, b] = await Promise.all([open(one, boardId, user), open(two, boardId, user)]);
  a.elements.set('before', 1);
  await eventually(() => expect(b.elements.size).toBe(1));

  const admin = one.deps.redis.duplicate();
  await admin.client('KILL', 'TYPE', 'PUBSUB');
  await admin.call('CLIENT', 'KILL', 'TYPE', 'NORMAL', 'SKIPME', 'YES');
  await admin.quit();
  a.elements.set('a', 1);
  a.elements.delete('before');
  b.elements.set('b', 1);
  await eventually(() => {
    expect(a.elements.toJSON()).toEqual({ a: 1, b: 1 });
    expect(b.elements.toJSON()).toEqual({ a: 1, b: 1 });
  });
});

test('a viewer receives changes and cannot make any', async () => {
  const viewer = await createUser(one.deps, 'Vi');
  const boardId = await createBoard(one.deps, user, [[viewer, 'viewer']]);
  const [owner, other, watching] = await Promise.all([
    open(one, boardId, user),
    open(two, boardId, user),
    open(one, boardId, viewer),
  ]);
  watching.elements.set('update', 1);
  // Reconnecting with local changes sends them as sync step 2.
  const reconnecting = await connect(one, boardId, viewer);
  reconnecting.elements.set('step 2', 1);
  await reconnecting.synced;

  owner.elements.set('owner', 1);
  await eventually(() => {
    expect(watching.elements.get('owner')).toBe(1);
    expect(other.elements.get('owner')).toBe(1);
  });
  await wait(400);
  expect(owner.elements.toJSON()).toEqual({ owner: 1 });
  expect(other.elements.toJSON()).toEqual({ owner: 1 });
  expect(await storedElements(one.deps, boardId)).toEqual({ owner: 1 });
});

test('a board survives closing every instance right after an edit', async () => {
  const instances = await Promise.all([startInstance(stack), startInstance(stack)]);
  const boardId = await createBoard(one.deps, user);
  const before = await one.deps.db.board.findUniqueOrThrow({ where: { id: boardId } });
  const clients = await Promise.all(instances.map((instance) => open(instance, boardId, user)));
  for (const [index, client] of clients.entries()) client.elements.set(`from ${index}`, index);
  // Received by the server, but well before the batch is due.
  await eventually(() => {
    for (const client of clients) expect(client.elements.size).toBe(2);
  });
  await Promise.all(instances.map(({ app }) => app.close()));
  expect(await Promise.all(clients.map(({ closed }) => closed))).toEqual([1001, 1001]);

  const reopened = await open(one, boardId, user);
  expect(reopened.elements.toJSON()).toEqual({ 'from 0': 0, 'from 1': 1 });
  const after = await one.deps.db.board.findUniqueOrThrow({ where: { id: boardId } });
  expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
});

test('opening a board does not count as a change', async () => {
  const boardId = await createBoard(one.deps, user);
  const first = await open(one, boardId, user);
  first.elements.set('a', 1);
  first.elements.delete('a');
  await wait(400);
  const read = () =>
    one.deps.db.board.findUniqueOrThrow({ where: { id: boardId }, include: { updates: true } });
  const before = await read();
  const second = await open(one, boardId, user);
  // Its sync step 2 repeats every deletion.
  await wait(400);
  expect(second.elements.size).toBe(0);
  expect(await read()).toEqual(before);
});

test('a change that depends on one the server has not seen is kept', async () => {
  const boardId = await createBoard(one.deps, user);
  const [a, b] = await Promise.all([open(one, boardId, user), open(two, boardId, user)]);
  const updates: Uint8Array[] = [];
  const doc = new Y.Doc();
  doc.on('update', (update) => updates.push(update));
  doc.getMap(ELEMENTS_MAP).set('first', 1);
  doc.getMap(ELEMENTS_MAP).set('second', 2);
  const [first, second] = updates as [Uint8Array, Uint8Array];

  a.sendUpdate(second);
  await wait(400);
  b.sendUpdate(first);
  const expected = { first: 1, second: 2 };
  // A third client, because the first two never put their own raw message in their document.
  const c = await open(one, boardId, user);
  await eventually(() => expect(c.elements.toJSON()).toEqual(expected));
  await eventually(async () => {
    expect(await storedElements(one.deps, boardId)).toEqual(expected);
  });
});

test('a burst of updates is stored in a few rows', async () => {
  const boardId = await createBoard(one.deps, user);
  const client = await open(one, boardId, user);
  for (let index = 0; index < 50; index += 1) {
    client.elements.set('x', index);
    await wait(5);
  }
  await eventually(async () => {
    expect(await storedElements(one.deps, boardId)).toEqual({ x: 49 });
  });
  expect(await one.deps.db.boardUpdate.count({ where: { boardId } })).toBeLessThanOrEqual(5);
});

test('many stored updates become a snapshot', async () => {
  const boardId = await createBoard(one.deps, user);
  const keys = Array.from({ length: 200 }, (_, index) => `key ${index}`);
  await one.deps.db.boardUpdate.createMany({
    data: keys.map((key) => ({ boardId, data: updateWith(key) })),
  });
  const client = await open(one, boardId, user);
  expect(client.elements.size).toBe(200);
  client.elements.set('one more', true);
  await eventually(async () => {
    expect(await one.deps.db.boardUpdate.count({ where: { boardId } })).toBe(0);
  });
  expect(Object.keys(await storedElements(one.deps, boardId))).toHaveLength(201);
});

test('two instances that compact at once lose nothing, and leave new updates alone', async () => {
  const boardId = await createBoard(one.deps, user);
  const add = async (count: number, name: string) => {
    for (let index = 0; index < count; index += 1)
      await one.deps.db.boardUpdate.create({
        data: { boardId, data: updateWith(`${name} ${index}`) },
      });
  };
  await add(50, 'before');
  await Promise.all([
    add(50, 'during'),
    ...[one, two, one, two].map(({ deps }) => compactBoard(deps.db, boardId, EMPTY)),
  ]);
  expect(Object.keys(await storedElements(one.deps, boardId))).toHaveLength(100);
  const snapshot = await one.deps.db.boardSnapshot.findUniqueOrThrow({ where: { boardId } });
  expect(snapshot.version).toBe(4);
});

test('a room with nobody left makes a snapshot and closes', async () => {
  const boardId = await createBoard(one.deps, user);
  const channel = `canvasly:board:${boardId}`;
  const subscribers = async () => (await one.deps.redis.pubsub('NUMSUB', channel))[1];
  const client = await open(one, boardId, user);
  client.elements.set('a', 1);
  await eventually(async () => expect(await subscribers()).toBe(1));
  await client.close();
  await eventually(async () => expect(await subscribers()).toBe(0), 15_000);
  expect(await one.deps.db.boardUpdate.count({ where: { boardId } })).toBe(0);
  expect((await open(one, boardId, user)).elements.toJSON()).toEqual({ a: 1 });
}, 20_000);

test('changes wait while the database fails, and are stored later', async () => {
  const boardId = await createBoard(one.deps, user);
  const [a, b] = await Promise.all([open(one, boardId, user), open(two, boardId, user)]);
  await whileBroken('BoardUpdate', async () => {
    a.elements.set('a', 1);
    await eventually(() => expect(b.elements.toJSON()).toEqual({ a: 1 }));
    await wait(500);
    a.elements.set('b', 2);
    await wait(100);
  });
  await eventually(async () => {
    expect(await storedElements(one.deps, boardId)).toEqual({ a: 1, b: 2 });
  });
});

test('a failed load closes who was waiting, and the next try works', async () => {
  const boardId = await createBoard(one.deps, user);
  await one.deps.db.boardUpdate.create({ data: { boardId, data: updateWith('stored') } });
  await whileBroken('BoardSnapshot', async () => {
    const clients = await Promise.all([connect(one, boardId, user), connect(one, boardId, user)]);
    expect(await Promise.all(clients.map(({ closed }) => closed))).toEqual([1011, 1011]);
  });
  const clients = await Promise.all([open(one, boardId, user), open(one, boardId, user)]);
  for (const client of clients) expect(client.elements.toJSON()).toEqual({ stored: true });
});

test('deleting an open board stops the saving without errors', async () => {
  const boardId = await createBoard(one.deps, user);
  const client = await open(one, boardId, user);
  client.elements.set('a', 1);
  await wait(50);
  await one.deps.db.board.delete({ where: { id: boardId } });
  await wait(400);
  await expect(compactBoard(one.deps.db, boardId, EMPTY)).resolves.toBeUndefined();
  expect(client.socket.readyState).toBe(client.socket.OPEN);
});
