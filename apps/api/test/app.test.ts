import { healthResponseSchema } from '@canvasly/shared';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { publishAccessChange, signAccessToken, subscribeToAccessChanges } from '../src/access.ts';
import { loadConfig } from '../src/config.ts';
import { type Stack, startStack } from './stack.ts';

let stack: Stack;
beforeAll(async () => {
  stack = await startStack();
});
afterAll(() => stack.stop());

test('GET /health answers with the shared schema', async () => {
  const { app } = await stack.startApp();
  const response = await app.inject('/health');
  expect(response.statusCode).toBe(200);
  expect(healthResponseSchema.parse(response.json())).toEqual({ status: 'ok' });
});

test('writes and WebSockets from another origin are refused', async () => {
  const { app } = await stack.startApp();
  const post = await app.inject({ method: 'POST', url: '/api/boards' });
  expect(post.statusCode).toBe(403);
  const upgrade = await app.inject({
    url: '/ws/boards/1',
    headers: { upgrade: 'websocket', origin: 'https://example.com' },
  });
  expect(upgrade.json()).toMatchObject({ error: 'bad_origin' });
});

test('access changes reach the other instances', async () => {
  const [one, two] = await Promise.all([stack.startApp(), stack.startApp()]);
  const change = { boardId: 'board' };
  const received = new Promise((resolve) => {
    void subscribeToAccessChanges(two.deps, resolve).then(() =>
      publishAccessChange(one.deps, change, one.app.log),
    );
  });
  expect(await received).toEqual(change);
});

test('an access token is a signed JWT', async () => {
  const { deps } = await stack.startApp();
  const token = await signAccessToken(deps, { userId: 'user', sessionId: 'session' });
  expect(token.split('.')).toHaveLength(3);
});

test('an invalid environment stops the boot and lists every problem', () => {
  const load = () => loadConfig({ PORT: 'abc', LOG_LEVEL: 'loud' });
  expect(load).toThrow(/PORT/);
  expect(load).toThrow(/LOG_LEVEL/);
  expect(load).toThrow(/JWT_SECRET/);
});
