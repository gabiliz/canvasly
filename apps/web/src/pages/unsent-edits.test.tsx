import { CLOSE_CODES } from '@canvasly/shared';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, test } from 'vitest';
import * as Y from 'yjs';
import { stubServer } from '../collab/test-server.ts';
import { stubCanvas } from '../test-canvas.ts';
import { rectangle } from '../test-elements.ts';
import {
  ANA,
  answer,
  refuse,
  renderApp,
  signedIn,
  signedOut,
  stubApi,
  testBoard,
  testId,
} from './test-app.tsx';

// With the real board, because the edits exist only while it is on the page.

const board = testBoard(2, { title: 'Roadmap', role: 'editor' });
const LOAD = `GET /boards/${board.id}`;
const BRUNO = { id: testId(9), email: 'bruno@example.com', name: 'Bruno' };

/** A board with one element, and a second one that the server does not have. */
async function openWithEdits({ edit = true } = {}) {
  stubCanvas({ width: 800, height: 600 });
  const server = stubServer();
  server.doc.getMap('elements').set('rectangle', new Y.Map(Object.entries(rectangle)));
  const api = stubApi({ ...signedIn, [LOAD]: () => answer(200, board) });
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

const elements = (count: number) => screen.getByText(`${count} elements on the board`);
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
