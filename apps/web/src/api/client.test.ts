import { userSchema } from '@canvasly/shared';
import { expect, test, vi } from 'vitest';
import { ANA, answer, lateAnswer, refuse, stubApi } from '../pages/test-app.tsx';
import { refreshSession, request } from './client.ts';

const me = () => request('GET', '/auth/me', { answer: userSchema });

/** An API whose access token has expired until someone refreshes it. */
function stubExpired() {
  let expired = true;
  const api = stubApi({
    'GET /auth/me': () => (expired ? refuse(401, 'unauthenticated') : answer(200, ANA)),
    'POST /auth/refresh': async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      expired = false;
      return answer(200, ANA);
    },
  });
  return api;
}

test('requests that expire together share one refresh, also with the board', async () => {
  const api = stubExpired();
  const results = await Promise.all([me(), me(), refreshSession(), me()]);
  expect(results).toEqual([ANA, ANA, true, ANA]);
  expect(api.count('POST /auth/refresh')).toBe(1);
});

test('a refusal that arrives after the refresh only tries again', async () => {
  const api = stubExpired();
  const late = lateAnswer();
  api.routes['GET /slow'] = () => late.promise;
  const slow = request('GET', '/slow', { answer: userSchema });
  await me();
  api.routes['GET /slow'] = () => answer(200, ANA);
  late.resolve(refuse(401, 'unauthenticated'));
  expect(await slow).toEqual(ANA);
  expect(api.count('POST /auth/refresh')).toBe(1);
});

test('gives up when a fresh token is refused too', async () => {
  const api = stubApi({
    'GET /auth/me': () => refuse(401, 'unauthenticated'),
    'POST /auth/refresh': () => answer(200, ANA),
  });
  await expect(me()).rejects.toMatchObject({ code: 'unauthenticated' });
  expect(api.calls).toEqual(['GET /auth/me', 'POST /auth/refresh', 'GET /auth/me']);
});

test('a wrong password does not refresh the session', async () => {
  const api = stubApi({ 'POST /auth/login': () => refuse(401, 'invalid_credentials') });
  const login = request('POST', '/auth/login', { answer: userSchema, body: {} });
  await expect(login).rejects.toMatchObject({ code: 'invalid_credentials' });
  expect(api.calls).toEqual(['POST /auth/login']);
});

test('only a refused refresh means signed out', async () => {
  const api = stubApi({ 'POST /auth/refresh': () => refuse(401, 'unauthenticated') });
  expect(await refreshSession()).toBe(false);
  api.routes['POST /auth/refresh'] = () => refuse(500, 'internal_error');
  await expect(refreshSession()).rejects.toMatchObject({ code: 'internal_error' });
  api.routes['POST /auth/refresh'] = () => Promise.reject(new TypeError('Failed to fetch'));
  await expect(refreshSession()).rejects.toMatchObject({ code: 'unreachable' });
});

test.each([
  ['an answer that does not match the contract', () => answer(200, { id: 1 })],
  ['an error page from a proxy', () => new Response('<h1>Bad gateway</h1>', { status: 502 })],
])('reports %s as unexpected', async (_name, handler) => {
  vi.stubGlobal('fetch', async () => handler());
  await expect(me()).rejects.toMatchObject({ code: 'unexpected' });
  vi.unstubAllGlobals();
});
