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
import { personColor } from './colors.ts';
import type { Access } from './provider.ts';
import { stubDisk } from './test-disk.ts';
import { createPeer, type FakeServer, stubServer } from './test-server.ts';

vi.mock('./disk.ts', async (original) => ({
  ...(await original<typeof import('./disk.ts')>()),
  getDisk: (await import('./test-disk.ts')).getFakeDisk,
}));
vi.mock('./attached-copy.ts', async () => ({
  attachCopy: (await import('./test-disk.ts')).attachFakeCopy,
}));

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
  isNew: boolean;
}

function Page({ roles, ...props }: PageProps) {
  return (
    <>
      <Link to="/other">Leave</Link>
      <CollaborativeBoard
        boardId="a board"
        title="Plans"
        refusal={null}
        role={useStore(roles)}
        user={ANA}
        onDiscard={() => {}}
        {...props}
      />
    </>
  );
}

async function setup(role: Role = 'editor', isNew = false) {
  stubCanvas({ width: 800, height: 600 });
  const server = stubServer();
  if (!isNew) server.doc.getMap('elements').set('rectangle', new Y.Map(Object.entries(rectangle)));
  const checkAccess = vi.fn(async (): Promise<Access> => 'granted');
  const onUnsentChange = vi.fn();
  const roles = createStore<Role>(() => role);
  const router = createMemoryRouter([
    { path: '/', element: <Page {...{ roles, checkAccess, onUnsentChange, isNew }} /> },
    { path: '/other', element: <p>Another page</p> },
  ]);
  const { container } = render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  );
  // The page checks who is signed in before it connects.
  await act(() => vi.advanceTimersByTimeAsync(0));
  return {
    checkAccess,
    container,
    onUnsentChange,
    router,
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
  const { accept, container, server } = await setup();
  expect(server.sockets.map(({ url }) => url)).toEqual([
    `ws://${window.location.host}/ws/boards/a%20board`,
  ]);
  expect(screen.getByRole('status').textContent).toBe('Loading the board…');
  expect(container.querySelector('canvas')).toBeNull();
  accept();
  expect(screen.getByText('1 element on the board')).toBeDefined();
  expect(screen.getByText('Connected')).toBeDefined();
  expect(screen.getByRole('button', { name: '1 person here' })).toBeDefined();
  await expectNoViolations(container);
});

test('draws on the board of everyone', async () => {
  const { accept, container, server } = await setup();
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
  const { accept, announced, server } = await setup();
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
  const { accept, server } = await setup();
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

test('leaves without asking when the edits are on disk, and says that they are', async () => {
  const disk = stubDisk();
  const { accept, container, server } = await setup();
  await act(() => vi.advanceTimersByTimeAsync(0));
  accept();
  act(() => server.close(1006));
  const finish = disk.pauseWrites();
  fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
  fireEvent.keyDown(document.body, { key: 'd', ctrlKey: true });
  expect(screen.getByText(/^Changes are saved on this device/)).toBeDefined();
  await expectNoViolations(container);
  vi.useFakeTimers();
  fireEvent.click(screen.getByText('Leave'));
  // It takes a moment, which is not worth a question.
  expect(screen.queryByText('Another page')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  await act(finish);
  expect(screen.getByText('Another page')).toBeDefined();
});

test('asks before leaving when the disk takes too long', async () => {
  const disk = stubDisk();
  const { accept, server } = await setup();
  await act(() => vi.advanceTimersByTimeAsync(0));
  accept();
  act(() => server.close(1006));
  disk.pauseWrites();
  fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
  fireEvent.keyDown(document.body, { key: 'd', ctrlKey: true });
  fireEvent.click(screen.getByText('Leave'));
  wait(1_000);
  expect(screen.getByRole('dialog', { name: 'Leave without saving?' })).toBeDefined();
});

test('Back without a connection saves the text on this device', async () => {
  const disk = stubDisk();
  const { accept, container, router, server } = await setup();
  await act(() => vi.advanceTimersByTimeAsync(0));
  accept();
  act(() => server.close(1006));
  typeNote(container, 'Long');
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
  await act(() => router.navigate('/other'));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByText('Another page')).toBeDefined();
  expect(disk.marks({ userId: ANA.id, boardId: 'a board' })).toHaveLength(1);
});

test('waits for the last edits to be sent also when they are on disk', async () => {
  stubDisk();
  const { accept, server } = await setup();
  accept();
  fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
  fireEvent.keyDown(document.body, { key: 'Delete' });
  await act(() => vi.advanceTimersByTimeAsync(0));
  fireEvent.click(screen.getByText('Leave'));
  expect(screen.queryByText('Another page')).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(screen.getByText('Another page')).toBeDefined();
  expect(server.doc.getMap('elements').size).toBe(0);
});

test('Back keeps a move with an arrow key that was not released', async () => {
  const { accept, router, server } = await setup();
  accept();
  const x = () => (server.doc.getMap('elements').get('rectangle') as Y.Map<unknown>).get('x');
  const before = Number(x());
  fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
  fireEvent.keyDown(document.body, { key: 'ArrowRight' });
  await act(() => router.navigate('/other'));
  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(screen.getByText('Another page')).toBeDefined();
  expect(x()).toBe(before + 5);
});

test('waits for the last edits to be sent, without asking', async () => {
  const { accept, server } = await setup();
  accept();
  fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
  fireEvent.keyDown(document.body, { key: 'Delete' });
  fireEvent.click(screen.getByText('Leave'));
  expect(screen.queryByText('Another page')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  wait(300);
  expect(screen.getByText('Another page')).toBeDefined();
  expect(server.doc.getMap('elements').size).toBe(0);
});

test('asks when sending the last edits takes too long', async () => {
  const { accept, server } = await setup();
  accept();
  server.answers = false;
  fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
  fireEvent.keyDown(document.body, { key: 'Delete' });
  fireEvent.click(screen.getByText('Leave'));
  wait(999);
  expect(screen.queryByRole('dialog')).toBeNull();
  wait(1);
  expect(screen.getByRole('dialog', { name: 'Leave without saving?' })).toBeDefined();
});

/** Opens a new note and types, without leaving the editor. */
function typeNote(container: HTMLElement, text: string) {
  fireEvent.keyDown(document.body, { key: 's' });
  const overlay = container.querySelectorAll('canvas')[1] as HTMLCanvasElement;
  act(() => {
    for (const type of ['pointerdown', 'pointerup'])
      overlay.dispatchEvent(new PointerEvent(type, { clientX: 100, clientY: 100 }));
  });
  const field = screen.getByRole('textbox', { name: 'Note text' });
  if (text) fireEvent.change(field, { target: { value: text } });
}

const notes = (server: FakeServer) =>
  Object.values(server.doc.getMap('elements').toJSON()).flatMap(({ text }) => text ?? []);

test('text being typed is unsent for the page and for the browser', async () => {
  const { accept, container, onUnsentChange } = await setup();
  accept();
  const isWarned = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  typeNote(container, '');
  expect(isWarned()).toBe(false);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Long' } });
  wait(1_500);
  expect(isWarned()).toBe(true);
  expect(onUnsentChange.mock.calls).toEqual([[true]]);
  // Going from the editor to the document is not a moment without anything to lose.
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
  expect(isWarned()).toBe(true);
  wait(300);
  expect(isWarned()).toBe(false);
  expect(onUnsentChange.mock.calls).toEqual([[true], [false]]);
});

test('Back finishes the text and sends it, without asking', async () => {
  const { accept, container, router, server } = await setup();
  accept();
  typeNote(container, 'Long');
  await act(() => router.navigate('/other'));
  expect(screen.queryByRole('dialog')).toBeNull();
  wait(300);
  expect(screen.getByText('Another page')).toBeDefined();
  expect(notes(server)).toEqual(['Long']);
});

test('Back without a connection keeps the text and asks', async () => {
  const { accept, container, router, server } = await setup();
  accept();
  act(() => server.close(1006));
  typeNote(container, 'Long');
  await act(() => router.navigate('/other'));
  expect(screen.getByRole('dialog', { name: 'Leave without saving?' })).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Stay on the board' }));
  expect(screen.getByText('2 elements on the board')).toBeDefined();
});

test.each([
  ['signedOut', /^Your session ended.*ana@example.com/, 'link', 'Sign in in a new tab'],
  ['otherAccount', /^Another account is signed in/, 'link', 'Open Canvasly in a new tab'],
  ['noAccess', /^This board was deleted/, 'button', 'Discard my last changes'],
  ['viewOnly', /^You can only view this board now/, 'button', 'Discard my last changes'],
] as const)('%s: says why the edits are still here', async (refusal, text, role, name) => {
  const { accept, checkAccess, container, server } = await setup();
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
  const { accept, container, server } = await setup();
  accept();
  fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
  fireEvent.keyDown(document.body, { key: 'd', ctrlKey: true });
  act(() => server.close(1009));
  expect(screen.getByText('Changes not sent')).toBeDefined();
  expect(screen.getByRole('alert').textContent).toMatch(/too big to send.*lost if you leave/);
  expect(screen.getByRole('button', { name: 'Discard my last changes' })).toBeDefined();
  // The work is still there, to copy what is worth keeping.
  expect(screen.getByText('2 elements on the board')).toBeDefined();
  await expectNoViolations(container);
});

test('follows someone from the list, and Escape stops', async () => {
  const { accept, announced, container, server } = await setup();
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

test('keys and copies inside a dialog are not for the board', async () => {
  const { accept } = await setup();
  accept();
  fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
  fireEvent.click(screen.getByRole('button', { name: '1 person here' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.keyDown(dialog, { key: 'Delete' });
  const setData = vi.fn();
  fireEvent.cut(dialog, { clipboardData: { setData } });
  expect(setData).not.toHaveBeenCalled();
  expect(screen.getByText('1 element on the board')).toBeDefined();
  fireEvent.keyDown(document.body, { key: 'Delete' });
  expect(screen.getByText('0 elements on the board')).toBeDefined();
});

test('a viewer has no way to edit in the interface', async () => {
  const { accept, container, server } = await setup('viewer');
  accept();
  expect(screen.getByText('View only')).toBeDefined();
  expect(screen.queryByRole('group', { name: 'Tools' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
  fireEvent.keyDown(document.body, { key: 'Delete' });
  fireEvent.keyDown(document.body, { key: 'd', ctrlKey: true });
  expect(screen.getByText('1 element on the board')).toBeDefined();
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

test('a new role starts over without what the server refused', async () => {
  const { accept, server, setRole } = await setup();
  accept();
  act(() => server.close(CLOSE_CODES.accessChanged));
  fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
  fireEvent.keyDown(document.body, { key: 'Delete' });
  expect(screen.getByText('0 elements on the board')).toBeDefined();
  setRole('viewer');
  await act(() => vi.advanceTimersByTimeAsync(0));
  accept();
  expect(screen.getByText('1 element on the board')).toBeDefined();
  expect(screen.getByText('View only')).toBeDefined();
});

test('a new board opens in Studio, with nothing to undo and nothing to warn about', async () => {
  const { accept, container, onUnsentChange, server } = await setup('owner', true);
  accept();
  expect(server.sockets).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Grid' }).ariaPressed).toBe('true');
  expect(screen.getByRole('button', { name: 'Undo' }).ariaDisabled).toBe('true');
  expect(screen.queryByRole('alert')).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(400));
  expect(server.doc.getMap('settings').get('look')).toBe('studio');
  expect(onUnsentChange.mock.calls.at(-1)).toEqual([false]);
  await expectNoViolations(container);
});

test('the laser is sent and seen, and is nothing to save or to warn about', async () => {
  const { accept, container, onUnsentChange, server } = await setup();
  accept();
  wait(500);
  fireEvent.keyDown(document.body, { key: 'k' });
  const overlay = container.querySelectorAll('canvas')[1] as HTMLCanvasElement;
  const send = (type: string, clientX: number) =>
    act(() => overlay.dispatchEvent(new PointerEvent(type, { clientX, clientY: 100 })));
  send('pointerdown', 100);
  send('pointermove', 200);
  // At once for the one who draws, in the color that the others see.
  const trail = overlay.nextElementSibling as SVGElement;
  expect(trail.children).toHaveLength(1);
  expect(trail.style.color).toBe(hexToRgb(personColor(ANA.id)));
  wait(50);
  expect(server.clientStates[0]?.laser).toHaveLength(2);

  // A fast mouse still keeps to the 20 messages per second.
  const before = server.count('awareness');
  for (let step = 0; step < 100; step++) {
    send('pointermove', 200 + step);
    wait(10);
  }
  expect(server.count('awareness') - before).toBeLessThanOrEqual(21);
  send('pointerup', 300);
  wait(1_200);
  expect(server.clientStates[0]).not.toHaveProperty('laser');
  expect(overlay.nextElementSibling).toBeNull();
  expect(server.count('update')).toBe(0);
  expect(onUnsentChange.mock.calls.flat()).not.toContain(true);
  expect(screen.getByRole('button', { name: 'Undo' }).ariaDisabled).toBe('true');
});

test('the trail of someone goes away when the connection does', async () => {
  const { accept, container, server } = await setup('viewer');
  accept();
  const bruno = createPeer(server, BRUNO);
  const trails = () => container.querySelectorAll('svg[style*="color"]');
  act(() => bruno.move({ laser: [{ x: 0, y: 0 }] }));
  wait(50);
  expect(trails()).toHaveLength(1);
  act(() => server.close(1006));
  wait(50);
  expect(trails()).toHaveLength(0);
});

const hexToRgb = (hex: string) =>
  `rgb(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(', ')})`;
