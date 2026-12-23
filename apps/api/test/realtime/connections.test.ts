/** Connections: who gets in, who is put out, and what a bad client cannot do. */
import { CLOSE_CODES, MAX_MESSAGE_BYTES, MESSAGE_SYNC } from '@canvasly/shared';
import * as encoding from 'lib0/encoding';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { writeSyncStep1 } from 'y-protocols/sync';
import * as Y from 'yjs';
import { publishAccessChange } from '../../src/access.ts';
import { type Stack, startStack } from '../stack.ts';
import {
  awarenessMessage,
  connect,
  createBoard,
  createUser,
  encodeMessage,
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
let owner: TestUser;
let guest: TestUser;
beforeAll(async () => {
  stack = await startStack();
  [one, two] = await Promise.all([startInstance(stack), startInstance(stack)]);
  [owner, guest] = await Promise.all([createUser(one.deps, 'Ana'), createUser(one.deps, 'Bia')]);
});
afterEach(() => {
  vi.useRealTimers();
});
afterAll(() => stack.stop());

const board = () => createBoard(one.deps, owner, [[guest, 'editor']]);

test('without access the socket closes with a code and no message', async () => {
  const boardId = await board();
  const stranger = await createUser(one.deps);
  const signedOut = await createUser(one.deps);
  await one.deps.db.session.delete({ where: { id: signedOut.sessionId } });
  const expired = await createUser(one.deps);
  await one.deps.db.session.update({
    where: { id: expired.sessionId },
    data: { expiresAt: new Date(0) },
  });
  const cases = [
    [boardId, null, CLOSE_CODES.unauthenticated],
    [boardId, signedOut, CLOSE_CODES.unauthenticated],
    [boardId, expired, CLOSE_CODES.unauthenticated],
    [boardId, stranger, CLOSE_CODES.notFound],
    [crypto.randomUUID(), owner, CLOSE_CODES.notFound],
    ['not-an-id', owner, CLOSE_CODES.notFound],
  ] as const;
  for (const [id, user, code] of cases) {
    const client = await connect(one, id, user);
    expect(await client.closed).toBe(code);
    expect(client.received).toBe(0);
  }
});

test('access changes close the right connections, on every instance', async () => {
  const boardId = await board();
  const [ownerClient, guestOne, guestTwo] = await Promise.all([
    open(one, boardId, owner),
    open(one, boardId, guest),
    open(two, boardId, guest),
  ]);
  const elsewhere = await open(two, await board(), guest);
  const member = { boardId_userId: { boardId, userId: guest.userId } };

  await one.deps.db.boardMember.update({ where: member, data: { role: 'viewer' } });
  await publishAccessChange(one.deps, { boardId });
  expect(await guestOne.closed).toBe(CLOSE_CODES.accessChanged);
  expect(await guestTwo.closed).toBe(CLOSE_CODES.accessChanged);

  const asViewer = await open(two, boardId, guest);
  await one.deps.db.boardMember.delete({ where: member });
  await publishAccessChange(one.deps, { boardId });
  expect(await asViewer.closed).toBe(CLOSE_CODES.notFound);

  await one.deps.db.session.delete({ where: { id: guest.sessionId } });
  await publishAccessChange(one.deps, { sessionId: guest.sessionId });
  expect(await elsewhere.closed).toBe(CLOSE_CODES.unauthenticated);
  expect(ownerClient.socket.readyState).toBe(ownerClient.socket.OPEN);

  await one.deps.db.board.delete({ where: { id: boardId } });
  await publishAccessChange(two.deps, { boardId });
  expect(await ownerClient.closed).toBe(CLOSE_CODES.notFound);
  guest = await createUser(one.deps, 'Bia');
});

test('a check every minute finds the access changes that nobody announced', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const instance = await startInstance(stack);
  const user = await createUser(one.deps);
  const client = await open(instance, await createBoard(one.deps, user), user);
  await one.deps.db.session.delete({ where: { id: user.sessionId } });
  // In two steps, so the client has time to answer the ping.
  vi.advanceTimersByTime(30_000);
  await wait(200);
  vi.advanceTimersByTime(30_000);
  expect(await client.closed).toBe(CLOSE_CODES.unauthenticated);
});

test('a client that does not answer pings is dropped', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const instance = await startInstance(stack);
  const boardId = await board();
  const alive = await open(instance, boardId, owner);
  const dead = await connect(instance, boardId, guest, { autoPong: false });
  await dead.synced;
  vi.advanceTimersByTime(30_000);
  await wait(200);
  vi.advanceTimersByTime(30_000);
  expect(await dead.closed).toBe(1006);
  expect(alive.socket.readyState).toBe(alive.socket.OPEN);
});

test('too many messages close the connection, and a normal pace does not', async () => {
  const boardId = await board();
  const [normal, noisy] = await Promise.all([open(one, boardId, owner), open(one, boardId, guest)]);
  const message = encodeMessage(MESSAGE_SYNC, (encoder) => writeSyncStep1(encoder, new Y.Doc()));
  for (let index = 0; index < 1000; index += 1) noisy.send(message);
  expect(await noisy.closed).toBe(CLOSE_CODES.rateLimited);
  for (let index = 0; index < 100; index += 1) {
    normal.elements.set('x', index);
    await wait(10);
  }
  expect(normal.socket.readyState).toBe(normal.socket.OPEN);
});

test('a message that is too big closes with 1009', async () => {
  const client = await open(one, await board(), owner);
  client.send(new Uint8Array(MAX_MESSAGE_BYTES + 1));
  expect(await client.closed).toBe(1009);
});

test('a client that does not read is dropped, and the others go on', async () => {
  const boardId = await board();
  const [writer, reader, slow] = await Promise.all([
    open(one, boardId, owner),
    open(one, boardId, guest),
    open(one, boardId, guest),
  ]);
  slow.socket.pause();
  for (let index = 0; index < 12; index += 1)
    writer.elements.set('image', new Uint8Array(4 * 1024 * 1024).fill(index));
  writer.elements.set('done', true);
  await eventually(() => expect(reader.elements.get('done')).toBe(true), 20_000);
  slow.socket.resume();
  expect(await slow.closed).toBe(1006);
}, 30_000);

test('malformed messages close only their connection and change nothing', async () => {
  const boardId = await board();
  const [a, b] = await Promise.all([open(one, boardId, owner), open(two, boardId, owner)]);
  a.elements.set('kept', 1);
  const source = new Y.Doc();
  source.getMap('elements').set('half', 1);
  source.getMap('elements').delete('half');
  source.getMap('elements').set('broken', 1);
  const update = Y.encodeStateAsUpdate(source);
  const sync = (step: number, payload: Uint8Array) =>
    encodeMessage(MESSAGE_SYNC, (encoder) => {
      encoding.writeVarUint(encoder, step);
      encoding.writeVarUint8Array(encoder, payload);
    });
  const messages: (Uint8Array | string)[] = [
    'text',
    new Uint8Array(),
    new Uint8Array([9, 9, 9]),
    new Uint8Array([MESSAGE_SYNC, 7, 0]),
    // Says it is longer than it is.
    new Uint8Array([MESSAGE_SYNC, 2, 200, 1]),
    sync(0, new Uint8Array([255])),
    sync(1, new Uint8Array(20).fill(255)),
    ...Array.from({ length: update.length - 1 }, (_, end) => sync(2, update.slice(0, end))),
    awarenessMessage(new Uint8Array([1, 1, 1, 3, 123, 123, 123])),
  ];
  for (const message of messages) {
    const client = await open(one, boardId, guest);
    client.send(message);
    expect(await client.closed).toBe(1007);
  }
  a.elements.set('after', 1);
  await eventually(() => expect(b.elements.toJSON()).toEqual({ kept: 1, after: 1 }));
  expect(a.elements.toJSON()).toEqual({ kept: 1, after: 1 });
}, 30_000);

test('messages sent during the access check are not lost', async () => {
  const boardId = await board();
  const client = await connect(one, boardId, owner);
  // The client sends it with its first message, long before the server answers.
  client.socket.once('open', () => client.elements.set('early', 1));
  const other = await open(two, boardId, guest);
  await eventually(() => expect(other.elements.toJSON()).toEqual({ early: 1 }));
});
