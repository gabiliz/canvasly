import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, test } from 'vitest';
import {
  ANA,
  answer,
  expectNoViolations,
  lateAnswer,
  refuse,
  renderApp,
  signedIn,
  signedOut,
  stubApi,
  testBoard,
} from './test-app.tsx';

const type = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

test('signing in goes back to the page that asked for it', async () => {
  const board = testBoard(2, { title: 'Roadmap' });
  const api = stubApi({
    ...signedOut,
    'POST /auth/login': () => answer(200, ANA),
    [`GET /boards/${board.id}/members`]: () => answer(200, { members: [] }),
    [`GET /boards/${board.id}`]: () => refuse(404, 'not_found'),
  });
  const { address } = renderApp(`/boards/${board.id}`);
  await screen.findByRole('heading', { name: 'Sign in' });
  await waitFor(() => expect(document.title).toBe('Sign in – Canvasly'));
  await expectNoViolations();
  type(/Email/, 'ana@example.com');
  type(/Password/, 'a long password');
  press('Sign in');
  const heading = await screen.findByRole('heading', { name: 'Board not found' });
  expect(address()).toBe(`/boards/${board.id}`);
  expect(document.activeElement).toBe(heading);
  expect(api.count('POST /auth/login')).toBe(1);
});

test('people who are signed in skip the form', async () => {
  stubApi({ ...signedIn, 'GET /boards': () => answer(200, { boards: [] }) });
  const { address } = renderApp('/login');
  await screen.findByRole('heading', { name: 'Your boards' });
  expect(address()).toBe('/');
});

test('explains each invalid field and focuses the first one', async () => {
  const api = stubApi(signedOut);
  renderApp('/register');
  await screen.findByRole('heading', { name: 'Create an account' });
  type(/Name/, 'Ana');
  type(/Password/, 'short');
  press('Create account');
  const email = screen.getByLabelText(/Email/);
  expect(document.activeElement).toBe(email);
  expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([
    'Enter an email address, such as ana@example.com.',
    'Enter a password with 10 to 128 characters.',
  ]);
  expect(screen.getByLabelText(/Name/).getAttribute('aria-invalid')).toBeNull();
  await expectNoViolations();
  expect(api.count('POST /auth/register')).toBe(0);
});

test('shows a taken email next to the field', async () => {
  stubApi({
    ...signedOut,
    'POST /auth/register': () => refuse(409, 'email_taken', 'There is already an account.'),
  });
  renderApp('/register');
  await screen.findByRole('heading', { name: 'Create an account' });
  type(/Name/, 'Ana');
  type(/Email/, 'ana@example.com');
  type(/Password/, 'a long password');
  press('Create account');
  await screen.findByText('There is already an account.');
  const email = screen.getByLabelText(/Email/);
  expect(email.getAttribute('aria-invalid')).toBe('true');
  expect(document.activeElement).toBe(email);
});

test('sends once, however often the button is pressed, and can try again after an error', async () => {
  const sent = lateAnswer();
  const api = stubApi({ ...signedOut, 'POST /auth/login': () => sent.promise });
  renderApp('/login');
  await screen.findByRole('heading', { name: 'Sign in' });
  type(/Email/, 'ana@example.com');
  type(/Password/, 'wrong');
  const form = screen.getByLabelText(/Email/).closest('form') as HTMLFormElement;
  fireEvent.submit(form);
  fireEvent.submit(form);
  fireEvent.click(await screen.findByRole('button', { name: 'Signing in…' }));
  sent.resolve(refuse(401, 'invalid_credentials', 'The email or the password is wrong.'));
  expect((await screen.findByRole('alert')).textContent).toBe(
    'The email or the password is wrong.',
  );
  expect(api.count('POST /auth/login')).toBe(1);
  press('Sign in');
  await waitFor(() => expect(api.count('POST /auth/login')).toBe(2));
});
