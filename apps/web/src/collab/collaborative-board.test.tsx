import { CLOSE_CODES, type Role } from '@canvasly/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { StrictMode } from 'react';
import { createMemoryRouter, Link, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { stubCanvas } from '../test-canvas.ts';
import { rectangle } from '../test-elements.ts';
import { CollaborativeBoard } from './collaborative-board.tsx';
import type { Access } from './provider.ts';
import { createPeer, stubServer } from './test-server.ts';

const ANA = { id: '5b1f8a52-6c1e-4b8e-9d4c-2f1f3f0e7a11', name: 'Ana', email: 'ana@example.com' };
const BRUNO = { id: 'c0a1b2c3-1111-4222-8333-444455556666', name: 'Bruno' };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const wait = (duration: number) => act(() => vi.advanceTimersByTime(duration));

interface PageProps {
  roles: StoreApi<Role>;
  checkAccess: () => Promise<Access>;
  onUnsentChange: (unsent: boolean) => void;
}

function Page({ roles, ...props }: PageProps) {
  return (
    <>
      <Link to="/other">Leave</Link>
      <CollaborativeBoard
        boardId="a board"
        role={useStore(roles)}
        user={ANA}
        onDiscard={() => {}}
        {...props}
      />
    </>
  );
}

function setup(role: Role = 'editor') {
  stubCanvas({ width: 800, height: 600 });
  const server = stubServer();
  server.doc.getMap('elements').set('rectangle', new Y.Map(Object.entries(rectangle)));
  const checkAccess = vi.fn(async (): Promise<Access> => 'granted');
  const onUnsentChange = vi.fn();
  const roles = createStore<Role>(() => role);
  const router = createMemoryRouter([
    { path: '/', element: <Page {...{ roles, checkAccess, onUnsentChange }} /> },
    { path: '/other', element: <p>Another page</p> },
  ]);
  const { container } = render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  );
  wait(0);
  return {
    checkAccess,
    container,
    onUnsentChange,
    server,
    accept: () => act(() => server.accept()),
    setRole: (next: Role) => act(() => roles.setState(next)),
    /** What is read aloud, without the visible label. */
    announced: () =>
      [...container.querySelectorAll('[role="status"]')].map((node) => node.textContent).join(''),
  };
}

async function expectNoViolations(container: HTMLElement) {
  vi.useRealTimers();
  // jsdom has no layout, so it cannot measure contrast.
  const { violations } = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false } },
  });
  expect(violations).toEqual([]);
}

test('opens one connection and shows the board once it is loaded', async () => {
  const { accept, container, server } = setup();
  expect(server.sockets.map(({ url }) => url)).toEqual([
    `ws://${window.location.host}/ws/boards/a%20board`,
  ]);
  expect(screen.getByRole('status').textContent).toBe('Loading the board…');
  expect(container.querySelector('canvas')).toBeNull();
  accept();
  expect(screen.getByText('1 elements on the board')).toBeDefined();
  expect(screen.getByText('Connected')).toBeDefined();
  expect(screen.getByRole('button', { name: '1 person here' })).toBeDefined();
  await expectNoViolations(container);
});

test('draws on the board of everyone', () => {
  const { accept, container, server } = setup();
  accept();
  fireEvent.keyDown(document.body, { key: 'r' });
  const overlay = container.querySelectorAll('canvas')[1] as HTMLCanvasElement;
  act(() => {
    for (const type of ['pointerdown', 'pointerup'])
      overlay.dispatchEvent(new PointerEvent(type, { clientX: 100, clientY: 100 }));
  });
  wait(50);
  expect(server.doc.getMap('elements').size).toBe(2);
  expect(server.clientStates[0]).toMatchObject({ user: { id: ANA.id, name: 'Ana' } });
});

test('short interruptions are shown but not announced', async () => {
  const { accept, announced, server } = setup();
  accept();
  act(() => server.close(1006));
  expect(screen.getByText('Reconnecting…')).toBeDefined();
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  accept();
  wait(5_000);
  expect(announced()).toBe('');

  act(() => server.close(1006));
  await act(() => vi.advanceTimersByTimeAsync(2_000));
  expect(announced()).toBe('Reconnecting…');
  accept();
  wait(2_000);
  expect(announced()).toBe('Connected');
});

test('asks before leaving with edits that were not sent', async () => {
  const { accept, server } = setup();
  accept();
  const leave = () => fireEvent.click(screen.getByText('Leave'));
  act(() => server.close(1006));
  fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
  fireEvent.keyDown(document.body, { key: 'd', ctrlKey: true });
  leave();
  expect(screen.getByRole('dialog', { name: 'Leave without saving?' })).toBeDefined();
  await expectNoViolations(document.body);
  vi.useFakeTimers();
  fireEvent.click(screen.getByRole('button', { name: 'Stay on the board' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByText('2 elements on the board')).toBeDefined();
  leave();
  fireEvent.click(screen.getByRole('button', { name: 'Leave anyway' }));
  expect(screen.getByText('Another page')).toBeDefined();
});

test('leaves by itself when the edits arrive', () => {
  const { accept, server } = setup();
  accept();
  fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
  fireEvent.keyDown(document.body, { key: 'Delete' });
  fireEvent.click(screen.getByText('Leave'));
  expect(screen.getByRole('dialog')).toBeDefined();
  wait(300);
  expect(screen.getByText('Another page')).toBeDefined();
  expect(server.doc.getMap('elements').size).toBe(0);
});

test.each([
  ['signedOut', /^Your session ended.*ana@example.com/, 'link', 'Sign in in a new tab'],
  ['otherAccount', /^Another account is signed in/, 'link', 'Open Canvasly in a new tab'],
  ['noAccess', /^This board was deleted/, 'button', 'Discard my last changes'],
  ['viewOnly', /^You can only view this board now/, 'button', 'Discard my last changes'],
] as const)('%s: says why the edits are still here', async (refusal, text, role, name) => {
  const { accept, checkAccess, container, server } = setup();
  accept();
  checkAccess.mockResolvedValue(refusal);
  act(() => server.close(1006));
  await act(() => vi.advanceTimersByTimeAsync(500));
  // Nothing to lose yet.
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
  fireEvent.keyDown(document.body, { key: 'd', ctrlKey: true });
  expect(screen.getByRole('alert').textContent).toMatch(text);
  expect(screen.getByRole(role, { name })).toBeDefined();
  if (role === 'link')
    expect(screen.getByRole('link', { name })).toHaveProperty('target', '_blank');
  expect(screen.queryByText('Changes will be sent later')).toBeNull();
  await expectNoViolations(container);
});

test('says in plain words that the edits are too big to send', async () => {
  const { accept, announced, container, server } = setup();
  accept();
  fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
  fireEvent.keyDown(document.body, { key: 'd', ctrlKey: true });
  act(() => server.close(1009));
  expect(screen.getByText('Changes not sent')).toBeDefined();
  expect(screen.getByText(/^Your last changes are too big to send/)).toBeDefined();
  // The work is still there, to copy what is worth keeping.
  expect(screen.getByText('2 elements on the board')).toBeDefined();
  wait(2_000);
  expect(announced()).toContain('too big to send');
  await expectNoViolations(container);
});

test('follows someone from the list, and Escape stops', async () => {
  const { accept, announced, container, server } = setup();
  accept();
  const bruno = createPeer(server, BRUNO);
  act(() => bruno.move({ view: { x: 1_000, y: 0, zoom: 2 } }));
  fireEvent.click(screen.getByRole('button', { name: '2 people here' }));
  expect(screen.getByRole('dialog', { name: 'People on this board' }).textContent).toContain(
    'Ana (you)',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Follow Bruno' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByText('Following Bruno')).toBeDefined();
  expect(announced()).toContain('Following Bruno');
  wait(3_000);
  expect(screen.getByText('200%')).toBeDefined();

  fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(screen.queryByText('Following Bruno')).toBeNull();
  // The selection was not part of it.
  fireEvent.keyDown(document.body, { key: 'Delete' });
  expect(screen.getByText('0 elements on the board')).toBeDefined();

  fireEvent.click(screen.getByRole('button', { name: '2 people here' }));
  await expectNoViolations(container);
});

test('keys and copies inside a dialog are not for the board', () => {
  const { accept } = setup();
  accept();
  fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
  fireEvent.click(screen.getByRole('button', { name: '1 person here' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.keyDown(dialog, { key: 'Delete' });
  const setData = vi.fn();
  fireEvent.cut(dialog, { clipboardData: { setData } });
  expect(setData).not.toHaveBeenCalled();
  expect(screen.getByText('1 elements on the board')).toBeDefined();
  fireEvent.keyDown(document.body, { key: 'Delete' });
  expect(screen.getByText('0 elements on the board')).toBeDefined();
});

test('a viewer has no way to edit in the interface', async () => {
  const { accept, container, server } = setup('viewer');
  accept();
  expect(screen.getByText('View only')).toBeDefined();
  expect(screen.queryByRole('group', { name: 'Tools' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
  fireEvent.keyDown(document.body, { key: 'Delete' });
  fireEvent.keyDown(document.body, { key: 'd', ctrlKey: true });
  expect(screen.getByText('1 elements on the board')).toBeDefined();
  const setData = vi.fn();
  fireEvent.copy(document.body, { clipboardData: { setData } });
  expect(setData).toHaveBeenCalledOnce();

  fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'o' } });
  const options = screen.getAllByRole('option').map((option) => option.textContent);
  expect(options.some((option) => option?.startsWith('Zoom to'))).toBe(true);
  expect(options.some((option) => /Undo|Redo|note/.test(option ?? ''))).toBe(false);
  expect(server.count('update') + server.count('step 2')).toBe(0);
  await expectNoViolations(container);
});

test('a new role starts over without what the server refused', () => {
  const { accept, server, setRole } = setup();
  accept();
  act(() => server.close(CLOSE_CODES.accessChanged));
  fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
  fireEvent.keyDown(document.body, { key: 'Delete' });
  expect(screen.getByText('0 elements on the board')).toBeDefined();
  setRole('viewer');
  wait(0);
  accept();
  expect(screen.getByText('1 elements on the board')).toBeDefined();
  expect(screen.getByText('View only')).toBeDefined();
});
