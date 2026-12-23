import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import {
  answer,
  expectNoViolations,
  refuse,
  renderApp,
  signedIn,
  signedOut,
  stubApi,
  testBoard,
} from './test-app.tsx';

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

test('visitors get an introduction', async () => {
  stubApi(signedOut);
  renderApp('/');
  await screen.findByRole('heading', { name: 'Canvasly' });
  const links = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
  expect(links).toEqual(['/register', '/login', '/demo']);
  await expectNoViolations();
});

test('each role gets what it may do, and titles are only text', async () => {
  const title = '<img src=x onerror=alert(1)>';
  const boards = [
    testBoard(2, { title: 'Mine' }),
    testBoard(3, { title: 'Edited', role: 'editor' }),
    testBoard(4, { title, role: 'viewer' }),
  ];
  stubApi({ ...signedIn, 'GET /boards': () => answer(200, { boards }) });
  const { container } = renderApp('/');
  await screen.findByRole('link', { name: title });
  expect(container.querySelector('img')).toBeNull();
  const items = screen.getAllByRole('listitem').map((item) => ({
    role: /Owner|Editor|Viewer/.exec(item.textContent ?? '')?.[0],
    actions: within(item)
      .queryAllByRole('button')
      .map((button) => button.ariaLabel),
  }));
  expect(items).toEqual([
    { role: 'Owner', actions: ['Rename Mine', 'Delete Mine'] },
    { role: 'Editor', actions: ['Rename Edited'] },
    { role: 'Viewer', actions: [] },
  ]);
  await expectNoViolations();
});

test('renames a board and returns the focus', async () => {
  let title = 'Old';
  stubApi({
    ...signedIn,
    'GET /boards': () => answer(200, { boards: [testBoard(2, { title })] }),
    [`PATCH /boards/${testBoard(2).id}`]: (body) => {
      title = (body as { title: string }).title;
      return answer(200, testBoard(2, { title }));
    },
  });
  renderApp('/');
  const rename = await screen.findByRole('button', { name: 'Rename Old' });
  rename.focus();
  fireEvent.click(rename);
  const field = screen.getByLabelText(/Title/) as HTMLInputElement;
  expect(field.value).toBe('Old');
  expect(document.activeElement).toBe(field);
  await expectNoViolations();
  fireEvent.change(field, { target: { value: '  ' } });
  press('Save');
  expect(screen.getByRole('alert').textContent).toContain('Enter a title');
  fireEvent.change(field, { target: { value: 'New' } });
  press('Save');
  await screen.findByRole('link', { name: 'New' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement?.ariaLabel).toBe('Rename New');
});

test('deletes only after confirming, and keeps the focus on the page', async () => {
  let boards = [testBoard(2), testBoard(3)];
  const call = `DELETE /boards/${testBoard(2).id}`;
  const api = stubApi({
    ...signedIn,
    'GET /boards': () => answer(200, { boards }),
    [call]: () => refuse(403, 'forbidden', 'Your role does not allow this.'),
  });
  renderApp('/');
  const trigger = await screen.findByRole('button', { name: 'Delete Board 2' });
  trigger.focus();
  fireEvent.click(trigger);
  expect(api.count(call)).toBe(0);
  press('Delete board');
  expect((await screen.findByRole('alert')).textContent).toBe('Your role does not allow this.');
  api.routes[call] = () => {
    boards = boards.slice(1);
    return answer(204);
  };
  press('Delete board');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByRole('link', { name: 'Board 2' })).toBeNull();
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Your boards' })),
  );
});

test('says when the boards could not be loaded, and tries again', async () => {
  const api = stubApi({
    ...signedIn,
    'GET /boards': () => refuse(429, 'rate_limited', 'Too many requests.'),
  });
  renderApp('/');
  expect((await screen.findByRole('alert')).textContent).toBe('Too many requests.');
  api.routes['GET /boards'] = () => answer(200, { boards: [] });
  press('Try again');
  await screen.findByText(/No boards yet/);
});

test('signing out forgets everything that was loaded', async () => {
  const api = stubApi({
    ...signedIn,
    'GET /boards': () => answer(200, { boards: [testBoard(2, { title: 'Secret' })] }),
    'POST /auth/logout': () => answer(204),
    'POST /auth/login': () =>
      answer(200, { id: testBoard(9).id, email: 'b@example.com', name: 'Bruno' }),
  });
  const { navigate } = renderApp('/');
  await screen.findByRole('link', { name: 'Secret' });
  press('Sign out');
  await screen.findByRole('heading', { name: 'Canvasly' });
  // The next person on this computer, before their own boards arrive.
  api.routes['GET /boards'] = () => new Promise(() => {});
  await navigate('/login');
  fireEvent.change(screen.getByLabelText(/Email/), { target: { value: 'b@example.com' } });
  fireEvent.change(screen.getByLabelText(/Password/), { target: { value: 'a long password' } });
  press('Sign in');
  await screen.findByText('Bruno');
  expect(screen.queryByRole('link', { name: 'Secret' })).toBeNull();
});

test('a session that ended elsewhere shows the introduction', async () => {
  stubApi({
    ...signedIn,
    'GET /boards': () => refuse(401, 'unauthenticated'),
    'POST /auth/refresh': () => refuse(401, 'unauthenticated'),
  });
  renderApp('/');
  await screen.findByRole('heading', { name: 'Canvasly' });
});
