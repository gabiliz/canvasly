import type { Member } from '@canvasly/shared';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import type { CollaborativeBoardProps } from '../collab/collaborative-board.tsx';
import {
  ANA,
  answer,
  expectNoViolations,
  refuse,
  renderApp,
  signedIn,
  stubApi,
  testBoard,
  testId,
} from './test-app.tsx';

const collab = vi.hoisted(() => ({
  props: null as CollaborativeBoardProps | null,
  mounted: vi.fn(),
}));
vi.mock('../collab/collaborative-board.tsx', async () => {
  const { useEffect } = await import('react');
  return {
    CollaborativeBoard: (props: CollaborativeBoardProps) => {
      collab.props = props;
      useEffect(() => collab.mounted(), []);
      return (
        <>
          {props.share}
          <p>{`Connected as ${props.role}`}</p>
        </>
      );
    },
  };
});
beforeEach(() => collab.mounted.mockClear());

const board = testBoard(2, { title: 'Roadmap' });
const LOAD = `GET /boards/${board.id}`;
const MEMBERS = `GET /boards/${board.id}/members`;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

async function open(routes: Parameters<typeof stubApi>[0] = {}) {
  const api = stubApi({ ...signedIn, [LOAD]: () => answer(200, board), ...routes });
  const page = renderApp(`/boards/${board.id}`);
  await screen.findByText('Connected as owner');
  return { ...page, api };
}

const check = () => act(async () => collab.props?.checkAccess());

test('a new role applies, and nothing restarts when it is the same', async () => {
  const { api } = await open();
  expect(document.title).toBe('Roadmap – Canvasly');
  expect(collab.props?.user).toEqual(ANA);
  await expectNoViolations();

  expect(await check()).toBe('granted');
  api.routes[LOAD] = () => answer(200, { ...board, role: 'viewer' });
  expect(await check()).toBe('viewOnly');
  await screen.findByText('Connected as viewer');
  expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
  expect(collab.mounted).toHaveBeenCalledTimes(1);
  // One request for each time, and none by itself.
  expect(api.count(LOAD)).toBe(3);
});

test('losing access replaces the board', async () => {
  const { api } = await open();
  api.routes[LOAD] = () => refuse(404, 'not_found');
  expect(await check()).toBe('noAccess');
  await screen.findByRole('heading', { name: 'Board not found' });
  expect(screen.queryByText(/Connected as/)).toBeNull();
  await expectNoViolations();
});

test('the end of the session goes to the sign-in page, and a network error does not', async () => {
  const { address, api } = await open();
  api.routes['GET /auth/me'] = () => refuse(401, 'unauthenticated');
  api.routes['POST /auth/refresh'] = () => refuse(500, 'internal_error');
  await act(async () => {
    await expect(collab.props?.checkAccess()).rejects.toMatchObject({ code: 'internal_error' });
  });
  expect(screen.getByText('Connected as owner')).toBeDefined();
  api.routes['POST /auth/refresh'] = () => refuse(401, 'unauthenticated');
  expect(await check()).toBe('signedOut');
  await screen.findByRole('heading', { name: 'Sign in' });
  expect(address()).toBe(`/login?next=${encodeURIComponent(`/boards/${board.id}`)}`);
});

test('another account opens the board as that person', async () => {
  const { api } = await open();
  api.routes['GET /auth/me'] = () => answer(200, { ...ANA, id: testId(9), name: 'Bruno' });
  expect(await check()).toBe('otherAccount');
  await waitFor(() => expect(collab.props?.user.name).toBe('Bruno'));
});

async function openSharing() {
  const bruno: Member = {
    user: { id: testId(5), email: 'bruno@example.com', name: 'Bruno' },
    role: 'editor',
  };
  let members: Member[] = [{ user: ANA, role: 'owner' }, bruno];
  const api = stubApi({
    ...signedIn,
    [LOAD]: () => answer(200, board),
    [MEMBERS]: () => answer(200, { members }),
    [`POST /boards/${board.id}/share`]: (body) => {
      const { email, role } = body as { email: string; role: Member['role'] };
      const user = email === bruno.user.email ? bruno.user : undefined;
      if (!user) return refuse(404, 'user_not_found', 'Nobody has an account with this email.');
      members = members.map((member) => (member.user === user ? { user, role } : member));
      return answer(200, { user, role });
    },
    [`DELETE /boards/${board.id}/members/${bruno.user.id}`]: () => {
      members = members.slice(0, 1);
      return answer(204);
    },
  });
  renderApp(`/boards/${board.id}`);
  fireEvent.click(await screen.findByRole('button', { name: 'Share' }));
  await screen.findByText('bruno@example.com');
  return api;
}

test('says when nobody has the email', async () => {
  await openSharing();
  await expectNoViolations();
  const email = screen.getByLabelText(/Email/);
  fireEvent.change(email, { target: { value: 'nobody@example.com' } });
  press('Add');
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Nobody has an account with this email.',
  );
  expect(document.activeElement).toBe(email);
});

test('changes a role and removes a member', async () => {
  await openSharing();
  const role = screen.getByRole('combobox', { name: 'Role of Bruno' });
  fireEvent.click(role);
  fireEvent.click(screen.getByRole('option', { name: 'Viewer' }));
  await screen.findByText('Bruno is now a viewer.');
  expect(role.textContent).toBe('Viewer');

  const remove = screen.getByRole('button', { name: 'Remove Bruno' });
  remove.focus();
  fireEvent.click(remove);
  await screen.findByText('Bruno was removed.');
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.queryByText('bruno@example.com')).toBeNull();
  expect(document.activeElement).toBe(dialog.getByRole('heading', { name: 'People with access' }));
});

test('a new board opens right away', async () => {
  const sent = vi.fn();
  stubApi({
    ...signedIn,
    'GET /boards': () => answer(200, { boards: [] }),
    'POST /boards': (body) => {
      sent(body);
      return answer(201, board);
    },
    [LOAD]: () => answer(200, board),
  });
  const { address } = renderApp('/');
  fireEvent.click(await screen.findByRole('button', { name: 'New board' }));
  fireEvent.change(screen.getByLabelText(/Title/), { target: { value: ' Roadmap ' } });
  press('Create');
  const heading = await screen.findByRole('heading', { name: 'Roadmap' });
  expect(address()).toBe(`/boards/${board.id}`);
  expect(sent).toHaveBeenCalledWith({ title: 'Roadmap' });
  expect(document.activeElement).toBe(heading);
});
