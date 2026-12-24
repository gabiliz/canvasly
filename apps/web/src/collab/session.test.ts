import type { Role } from '@canvasly/shared';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { rectangle } from '../test-elements.ts';
import type { Access } from './provider.ts';
import { openSession, type Session } from './session.ts';
import { stubDisk } from './test-disk.ts';
import { type FakeServer, stubServer } from './test-server.ts';

vi.mock('./disk.ts', async (original) => ({
  ...(await original<typeof import('./disk.ts')>()),
  getDisk: (await import('./test-disk.ts')).getFakeDisk,
}));
vi.mock('./attached-copy.ts', async () => ({
  attachCopy: (await import('./test-disk.ts')).attachFakeCopy,
}));

const ANA = { id: 'ana', name: 'Ana' };
const BRUNO = { id: 'bruno', name: 'Bruno' };
const COPY = { userId: ANA.id, boardId: 'plans' };

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(1);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const wait = (duration = 0) => vi.advanceTimersByTimeAsync(duration);

/** One tab with the board. It is still not connected. */
async function open({ user = ANA, role = 'editor' as Role, access = 'granted' as Access } = {}) {
  const checkAccess = vi.fn(async () => access);
  const session = openSession({
    boardId: COPY.boardId,
    title: () => 'Plans',
    role,
    user,
    checkAccess,
    refusal: null,
  });
  let closed = false;
  const close = () => {
    if (!closed) session.close();
    closed = true;
  };
  onTestFinished(close);
  await wait();
  return { ...session, checkAccess, close };
}

const draw = ({ document }: Session, id: string) => document.change([{ ...rectangle, id }]);
const drawn = ({ document }: Session) => [...document.elements.keys()].sort();
const stored = (server: FakeServer) => Object.keys(server.doc.getMap('elements').toJSON()).sort();
const state = ({ connection }: Session) => connection.getState();
const isWarned = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

/** Leaves two elements on disk, of which the server has only `sent`. */
async function leaveUnsent(server: FakeServer) {
  const tab = await open();
  server.accept();
  draw(tab, 'sent');
  await wait(1_000);
  server.close(1006);
  draw(tab, 'unsent');
  await wait();
  tab.close();
}

test('edits made offline are there the next time, and unsaved until the server confirms', async () => {
  const disk = stubDisk();
  const server = stubServer();
  await leaveUnsent(server);
  expect(stored(server)).toEqual(['sent']);
  expect(disk.marks(COPY)).toHaveLength(1);

  const again = await open();
  // Before the server says anything.
  expect(drawn(again)).toEqual(['sent', 'unsent']);
  expect(state(again)).toMatchObject({ loaded: true, unsaved: true });
  server.accept();
  expect(stored(server)).toEqual(['sent', 'unsent']);
  expect(state(again).unsaved).toBe(true);
  await wait(1_000);
  expect(state(again).unsaved).toBe(false);
  expect(disk.marks(COPY)).toEqual([]);
  again.close();
  expect(state(await open())).toMatchObject({ loaded: true, unsaved: false });
});

test('checks who is signed in before it sends what was on disk', async () => {
  stubDisk();
  const server = stubServer();
  await leaveUnsent(server);
  const connections = server.sockets.length;
  const again = await open({ access: 'otherAccount' });
  await wait(60_000);
  expect(server.sockets).toHaveLength(connections);
  expect(state(again)).toMatchObject({ refusal: 'otherAccount', unsaved: true });
});

test('checks who is signed in before the first connection too', async () => {
  const server = stubServer();
  const { checkAccess, connection } = await open({ access: 'otherAccount' });
  expect(checkAccess).toHaveBeenCalledOnce();
  expect(server.sockets).toHaveLength(0);
  expect(connection.getState()).toMatchObject({ loaded: false, refusal: 'otherAccount' });
});

test('the copy of one user is not for another', async () => {
  stubDisk();
  const server = stubServer();
  await leaveUnsent(server);
  const bruno = await open({ user: BRUNO });
  expect(state(bruno)).toMatchObject({ loaded: false, unsaved: false });
  server.accept();
  await wait(1_000);
  expect(drawn(bruno)).toEqual(['sent']);
  expect(stored(server)).toEqual(['sent']);
});

test('a board that was never loaded waits for the server, also the second time', async () => {
  const disk = stubDisk();
  const server = stubServer();
  const first = await open();
  first.close();
  expect(disk.copies.size).toBe(1);
  const second = await open();
  expect(state(second).loaded).toBe(false);
  server.accept();
  expect(state(second).loaded).toBe(true);
});

test('leaving loses edits only until they are on disk', async () => {
  const disk = stubDisk();
  const server = stubServer();
  const tab = await open();
  server.accept();
  await wait();
  server.close(1006);
  const finish = disk.pauseWrites();
  draw(tab, 'one');
  await wait();
  expect(isWarned()).toBe(true);
  await finish();
  await wait();
  expect(isWarned()).toBe(false);
  // Still not sent, which is what the page has to know.
  expect(tab.unsent.getState()).toBe(true);

  disk.full = true;
  draw(tab, 'two');
  await wait();
  expect(isWarned()).toBe(true);
  expect(tab.copy.getState().keeps).toBe(false);
  await wait(500);
  server.accept();
  await wait(1_000);
  expect(stored(server)).toEqual(['one', 'two']);
  expect(isWarned()).toBe(false);
});

test('a disk that does not answer only delays the connection', async () => {
  vi.spyOn(console, 'warn').mockReturnValue();
  stubDisk().stuck = true;
  const server = stubServer();
  const tab = await open();
  await wait(2_999);
  expect(server.sockets).toHaveLength(0);
  await wait(10);
  server.accept();
  draw(tab, 'one');
  expect(isWarned()).toBe(true);
  await wait(1_000);
  expect(stored(server)).toEqual(['one']);
});

test('leaving while the disk is being read opens nothing', async () => {
  const disk = stubDisk();
  const server = stubServer();
  (await open()).close();
  const session = openSession({
    boardId: 'other',
    title: () => 'Other',
    role: 'editor',
    user: ANA,
    checkAccess: async () => 'granted',
    refusal: null,
  });
  session.close();
  const before = server.sockets.length;
  await wait(60_000);
  expect(server.sockets).toHaveLength(before);
  expect(await disk.boards(ANA.id)).toEqual([COPY.boardId]);
});

test('a copy deleted by another tab leaves the board working, with the warnings', async () => {
  const disk = stubDisk();
  const server = stubServer();
  const tab = await open();
  server.accept();
  await wait();
  server.close(1006);
  draw(tab, 'one');
  await wait();
  expect(isWarned()).toBe(false);
  await disk.remove(COPY);
  expect(isWarned()).toBe(true);
  draw(tab, 'two');
  expect(drawn(tab)).toEqual(['one', 'two']);
  // Signing out deleted it, so it must not come back.
  expect(disk.copies.size).toBe(0);
});

test('after the disk fails, what the server confirms does not stay unsent on it', async () => {
  const disk = stubDisk();
  const server = stubServer();
  const session = await open();
  server.accept();
  await wait();
  server.close(1006);
  draw(session, 'stored');
  await wait();
  disk.full = true;
  draw(session, 'not stored');
  await wait();
  expect(session.copy.getState().keeps).toBe(false);
  expect(disk.marks(COPY)).toHaveLength(1);
  await wait(1_000);
  server.accept();
  await wait(400);
  expect(stored(server)).toEqual(['not stored', 'stored']);
  expect(disk.marks(COPY)).toEqual([]);
});

test('one tab confirms the edits that it read, and not the newer ones of another', async () => {
  const disk = stubDisk();
  const server = stubServer();
  const one = await open();
  server.accept();
  await wait();
  server.close(1006);
  draw(one, 'old');
  await wait();
  const two = await open();
  expect(drawn(two)).toEqual(['old']);
  draw(one, 'new');
  await wait();
  // The fake server talks to the last connection, which is the one of the second tab.
  server.accept();
  await wait(400);
  expect(state(two).unsaved).toBe(false);
  expect(stored(server)).toEqual(['old']);
  expect(disk.marks(COPY)).toHaveLength(1);
  one.close();
  two.close();
  expect(state(await open())).toMatchObject({ unsaved: true });
});

test('a former editor starts over, because the server may have refused what is on disk', async () => {
  const disk = stubDisk();
  const server = stubServer();
  const editor = await open();
  server.accept();
  draw(editor, 'refused');
  await wait(1_000);
  editor.close();
  server.doc.getMap('elements').delete('refused');

  const viewer = await open({ role: 'viewer' });
  expect(state(viewer).loaded).toBe(false);
  expect(drawn(viewer)).toEqual([]);
  server.accept();
  await wait(1_000);
  viewer.close();
  // From now on it is the copy of a viewer.
  expect(state(await open({ role: 'viewer' })).loaded).toBe(true);
  expect(disk.marks(COPY)).toEqual([]);
});

test('a viewer does not touch the unsent edits of a tab that was open before', async () => {
  const disk = stubDisk();
  const server = stubServer();
  await leaveUnsent(server);
  const viewer = await open({ role: 'viewer' });
  expect(drawn(viewer)).toEqual([]);
  expect(viewer.copy.getState().keeps).toBe(false);
  expect(disk.marks(COPY)).toHaveLength(1);
});
