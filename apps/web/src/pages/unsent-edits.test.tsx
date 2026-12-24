import { CLOSE_CODES } from '@canvasly/shared';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import { stubDisk } from '../collab/test-disk.ts';
import { stubServer } from '../collab/test-server.ts';
import { stubCanvas } from '../test-canvas.ts';
import { rectangle } from '../test-elements.ts';
import {
  ANA,
  answer,
  expectNoViolations,
  refuse,
  renderApp,
  signedIn,
  signedOut,
  stubApi,
  testBoard,
  testId,
} from './test-app.tsx';

vi.mock('../collab/disk.ts', async (original) => ({
  ...(await original<typeof import('../collab/disk.ts')>()),
  getDisk: (await import('../collab/test-disk.ts')).getFakeDisk,
}));
vi.mock('../collab/attached-copy.ts', async () => ({
  attachCopy: (await import('../collab/test-disk.ts')).attachFakeCopy,
}));

// With the real board, because the edits can exist only while it is on the page.

const board = testBoard(2, { title: 'Roadmap', role: 'editor' });
const LOAD = `GET /boards/${board.id}`;
const BRUNO = { id: testId(9), email: 'bruno@example.com', name: 'Bruno' };

/** A board with one element, and a second one that the server does not have. */
async function openWithEdits({ edit = true } = {}) {
  stubCanvas({ width: 800, height: 600 });
  const server = stubServer();
  server.doc.getMap('elements').set('rectangle', new Y.Map(Object.entries(rectangle)));
  const api = stubApi({
    ...signedIn,
    [LOAD]: () => answer(200, board),
    'GET /boards': () => answer(200, { boards: [board] }),
  });
  const page = renderApp(`/boards/${board.id}`);
  await waitFor(() => expect(server.sockets).toHaveLength(1));
  act(() => server.accept());
  act(() => server.close(CLOSE_CODES.unauthenticated));
  if (edit) {
    fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: 'd', ctrlKey: true });
  }
  return { ...page, api, server };
}

const elements = (count: number) =>
  screen.getByText(`${count} element${count === 1 ? '' : 's'} on the board`);
/** The person looks at this tab again. */
const comeBack = () => act(async () => void window.dispatchEvent(new Event('focus')));

test('the session ends: the edits stay, and are sent after signing in again', async () => {
  const { address, api, server } = await openWithEdits();
  Object.assign(api.routes, signedOut);
  expect((await screen.findByRole('alert')).textContent).toMatch(/^Your session ended/);
  elements(2);
  expect(address()).toBe(`/boards/${board.id}`);
  // Leaving is still possible, after asking.
  fireEvent.click(screen.getByRole('link', { name: 'Back to your boards' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Stay on the board' }));

  Object.assign(api.routes, signedIn);
  await comeBack();
  await waitFor(() => expect(server.sockets).toHaveLength(2));
  act(() => server.accept());
  expect(server.doc.getMap('elements').size).toBe(2);
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  await screen.findByText('Connected');
  // The same board and not a new one, which would have to connect too.
  await new Promise((resolve) => setTimeout(resolve, 400));
  elements(2);
  expect(server.sockets).toHaveLength(2);
});

test('the session ends without edits: goes to the sign-in page', async () => {
  const { api } = await openWithEdits({ edit: false });
  Object.assign(api.routes, signedOut);
  await screen.findByRole('heading', { name: 'Sign in' });
});

test('another account signs in: nothing is sent in its name', async () => {
  const { api, server } = await openWithEdits();
  api.routes['GET /auth/me'] = () => answer(200, BRUNO);
  expect((await screen.findByRole('alert')).textContent).toMatch(/^Another account/);
  await comeBack();
  elements(2);
  expect(server.sockets).toHaveLength(1);
  expect(server.doc.getMap('elements').size).toBe(1);

  Object.assign(api.routes, signedIn);
  await comeBack();
  await waitFor(() => expect(server.sockets).toHaveLength(2));
});

test('access removed: the edits stay until the person discards them', async () => {
  const { api, server } = await openWithEdits();
  api.routes[LOAD] = () => refuse(404, 'not_found');
  expect((await screen.findByRole('alert')).textContent).toMatch(/^This board was deleted/);
  elements(2);
  fireEvent.click(screen.getByRole('button', { name: 'Discard my last changes' }));
  await screen.findByRole('heading', { name: 'Board not found' });
  expect(server.sockets).toHaveLength(1);
});

test('now a viewer: discarding opens the board again as the server has it', async () => {
  const { api, server } = await openWithEdits();
  api.routes[LOAD] = () => answer(200, { ...board, role: 'viewer' });
  expect((await screen.findByRole('alert')).textContent).toMatch(/^You can only view/);
  fireEvent.click(screen.getByRole('button', { name: 'Discard my last changes' }));
  await waitFor(() => expect(server.sockets).toHaveLength(2));
  act(() => server.accept());
  elements(1);
  expect(screen.getByText('View only')).toBeDefined();
});

test('the board cannot be loaded again: it stays, and tries later', async () => {
  const { api, server } = await openWithEdits();
  let user = ANA;
  // Signing in as someone else and back also drops what the page had loaded.
  api.routes['GET /auth/me'] = () => answer(200, user);
  api.routes[LOAD] = () => refuse(500, 'internal_error');
  user = BRUNO;
  await screen.findByRole('alert');
  user = ANA;
  await comeBack();
  await waitFor(() => expect(api.count(LOAD)).toBeGreaterThan(1));
  elements(2);
  expect(server.sockets).toHaveLength(1);
  api.routes[LOAD] = () => answer(200, board);
  await comeBack();
  await waitFor(() => expect(server.sockets).toHaveLength(2));
});

const COPY = { userId: ANA.id, boardId: board.id };

/** Ana left the board with an edit that is only on this device, or with none. */
async function leaveCopy({ edit = true } = {}) {
  const disk = stubDisk();
  const opened = await openWithEdits({ edit });
  if (edit) await screen.findByText(/^Changes are saved on this device/);
  await waitFor(() => expect(disk.marks(COPY)).toHaveLength(edit ? 1 : 0));
  await opened.navigate('/');
  await screen.findByRole('heading', { name: 'Your boards' });
  return { ...opened, disk };
}

test('access was removed while away: shows the edits, and discarding deletes them', async () => {
  const { api, disk, navigate, server } = await leaveCopy();
  api.routes[LOAD] = () => refuse(404, 'not_found');
  const connections = server.sockets.length;
  await navigate(`/boards/${board.id}`);
  expect((await screen.findByRole('alert')).textContent).toMatch(/^This board was deleted/);
  screen.getByRole('heading', { name: 'Roadmap' });
  elements(2);
  fireEvent.click(screen.getByRole('button', { name: 'Discard my last changes' }));
  await screen.findByRole('heading', { name: 'Board not found' });
  expect(disk.copies.size).toBe(0);
  expect(server.sockets).toHaveLength(connections);
});

test('became a viewer while away: discarding opens the board as the server has it', async () => {
  const { api, disk, navigate, server } = await leaveCopy();
  api.routes[LOAD] = () => answer(200, { ...board, role: 'viewer' });
  const connections = server.sockets.length;
  await navigate(`/boards/${board.id}`);
  expect((await screen.findByRole('alert')).textContent).toMatch(/^You can only view/);
  elements(2);
  fireEvent.click(screen.getByRole('button', { name: 'Discard my last changes' }));
  await waitFor(() => expect(server.sockets).toHaveLength(connections + 1));
  act(() => server.accept());
  elements(1);
  screen.getByText('View only');
  expect(disk.marks(COPY)).toEqual([]);
});

test('access came back before discarding: the edits are sent', async () => {
  const { api, navigate, server } = await leaveCopy();
  api.routes[LOAD] = () => refuse(404, 'not_found');
  const connections = server.sockets.length;
  await navigate(`/boards/${board.id}`);
  await screen.findByRole('alert');
  api.routes[LOAD] = () => answer(200, board);
  await comeBack();
  await waitFor(() => expect(server.sockets).toHaveLength(connections + 1));
  act(() => server.accept());
  expect(server.doc.getMap('elements').size).toBe(2);
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});

test('access was removed and nothing is unsent: deletes the copy without a word', async () => {
  const { api, disk, navigate } = await leaveCopy({ edit: false });
  expect(disk.copies.size).toBe(1);
  api.routes[LOAD] = () => refuse(404, 'not_found');
  await navigate(`/boards/${board.id}`);
  await screen.findByRole('heading', { name: 'Board not found' });
  expect(disk.copies.size).toBe(0);
});

const signOut = () => fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

test('signing out warns about the edits that were not sent, and deletes only that user', async () => {
  const { api, disk } = await leaveCopy();
  await disk.attach({ userId: BRUNO.id, boardId: board.id }, new Y.Doc(), () => {});
  api.routes['POST /auth/logout'] = () => refuse(500, 'internal_error');
  signOut();
  const dialog = await screen.findByRole('dialog', { name: 'Sign out and lose changes?' });
  expect(dialog.textContent).toContain('“Roadmap”');
  await expectNoViolations();
  fireEvent.click(screen.getByRole('button', { name: 'Stay signed in' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.count('POST /auth/logout')).toBe(0);

  signOut();
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out anyway' }));
  await screen.findByRole('alert');
  // Still signed in, so nothing is deleted.
  expect(disk.marks(COPY)).toHaveLength(1);

  api.routes['POST /auth/logout'] = () => answer(204);
  signOut();
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out anyway' }));
  await screen.findByRole('link', { name: 'Sign in' });
  expect(await disk.boards(ANA.id)).toEqual([]);
  expect(await disk.boards(BRUNO.id)).toEqual([board.id]);
});

test('signing out with everything sent asks nothing', async () => {
  const { api, disk } = await leaveCopy({ edit: false });
  api.routes['POST /auth/logout'] = () => answer(204);
  signOut();
  await screen.findByRole('link', { name: 'Sign in' });
  expect(disk.copies.size).toBe(0);
});

test('a session that ended by itself keeps the edits for the next time', async () => {
  const { api, disk, navigate } = await leaveCopy();
  Object.assign(api.routes, signedOut);
  await navigate(`/boards/${board.id}`);
  const notice = await screen.findByRole('alert');
  expect(notice.textContent).toMatch(/^Your session ended/);
  expect(notice.parentElement?.textContent).toContain('They are saved on this device');
  // Nothing is lost, so there is nothing to ask.
  await navigate('/');
  await screen.findByRole('link', { name: 'Sign in' });
  expect(disk.marks(COPY)).toHaveLength(1);
});
