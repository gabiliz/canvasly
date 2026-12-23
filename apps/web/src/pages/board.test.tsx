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
      return <p>{`Connected as ${props.role}`}</p>;
    },
  };
});
beforeEach(() => collab.mounted.mockClear());

const board = testBoard(2, { title: 'Roadmap' });
const LOAD = `GET /boards/${board.id}`;
const MEMBERS = `GET /boards/${board.id}/members`;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

test('a new role applies, and nothing restarts when it is the same', async () => {
  const api = stubApi({ ...signedIn, [LOAD]: () => answer(200, board) });
  renderApp(`/boards/${board.id}`);
  await screen.findByText('Connected as owner');
  expect(document.title).toBe('Roadmap – Canvasly');
  expect(collab.props?.user).toEqual(ANA);
  await expectNoViolations();

  act(() => collab.props?.onAccessChanged());
  await waitFor(() => expect(api.count(LOAD)).toBe(2));
  api.routes[LOAD] = () => answer(200, { ...board, role: 'viewer' });
  act(() => collab.props?.onAccessChanged());
  await screen.findByText('Connected as viewer');
  expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
  expect(collab.mounted).toHaveBeenCalledTimes(1);
  // One request for each time, and none by itself.
  expect(api.count(LOAD)).toBe(3);
});

test('losing access replaces the board', async () => {
  const api = stubApi({ ...signedIn, [LOAD]: () => answer(200, board) });
  renderApp(`/boards/${board.id}`);
  await screen.findByText('Connected as owner');
  api.routes[LOAD] = () => refuse(404, 'not_found');
  act(() => collab.props?.onAccessChanged());
  await screen.findByRole('heading', { name: 'Board not found' });
  expect(screen.queryByText(/Connected as/)).toBeNull();
  await expectNoViolations();
});

test('the end of the session goes to the sign-in page, and a network error does not', async () => {
  const api = stubApi({
    ...signedIn,
    [LOAD]: () => answer(200, board),
    'POST /auth/refresh': () => refuse(500, 'internal_error'),
  });
  const { address } = renderApp(`/boards/${board.id}`);
  await screen.findByText('Connected as owner');
  await expect(collab.props?.refreshSession()).rejects.toMatchObject({ code: 'internal_error' });
  expect(screen.getByText('Connected as owner')).toBeDefined();
  api.routes['POST /auth/refresh'] = () => refuse(401, 'unauthenticated');
  await act(async () => expect(await collab.props?.refreshSession()).toBe(false));
  await screen.findByRole('heading', { name: 'Sign in' });
  expect(address()).toBe(`/login?next=${encodeURIComponent(`/boards/${board.id}`)}`);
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

test('keys pressed in the dialog do not reach the board', async () => {
  await openSharing();
  const onKeyDown = vi.fn();
  window.addEventListener('keydown', onKeyDown);
  fireEvent.keyDown(screen.getByRole('button', { name: 'Remove Bruno' }), { key: 'Delete' });
  window.removeEventListener('keydown', onKeyDown);
  expect(onKeyDown).not.toHaveBeenCalled();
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
