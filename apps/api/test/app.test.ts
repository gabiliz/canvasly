import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { healthResponseSchema } from '@canvasly/shared';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { publishAccessChange, signAccessToken, subscribeToAccessChanges } from '../src/access.ts';
import { loadConfig } from '../src/config.ts';
import { ORIGIN, type Stack, startStack } from './stack.ts';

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

describe('with the web app', () => {
  let root: string;
  let app: Awaited<ReturnType<Stack['startApp']>>['app'];
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'canvasly-web-'));
    await mkdir(join(root, 'assets'));
    await writeFile(join(root, 'index.html'), '<title>Canvasly</title>');
    await writeFile(join(root, 'assets/app-1a2b.js'), 'start()');
    ({ app } = await stack.startApp({ WEB_ROOT: root }));
  });
  afterAll(() => rm(root, { recursive: true }));

  const open = (url: string) =>
    app.inject({ url, headers: { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' } });

  test.each(['/', '/boards/1', '/sign-in?next=/api/boards'])('opens %s as a page', async (url) => {
    const response = await open(url);
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('Canvasly');
    expect(response.headers['cache-control']).toBe('no-cache');
    const policy = response.headers['content-security-policy'];
    expect(policy).toContain("connect-src 'self' ws://localhost:5174");
    expect(policy).not.toContain('upgrade-insecure-requests');
  });

  test('browsers keep the files with a hash in the name', async () => {
    const response = await app.inject('/assets/app-1a2b.js');
    expect(response.body).toBe('start()');
    expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  test.each(['/assets/app-old.js', '/api/nothing', '/ws/nothing'])('%s is a 404', async (url) => {
    const response = await open(url);
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: 'not_found' });
  });

  test('only a browser that opens a page gets the page', async () => {
    expect((await app.inject('/boards/1')).statusCode).toBe(404);
    const post = { method: 'POST', url: '/boards/1', headers: { origin: ORIGIN } } as const;
    expect((await app.inject(post)).statusCode).toBe(404);
  });

  test('files do not count for the rate limit, and the API does', async () => {
    expect((await open('/')).headers).not.toHaveProperty('x-ratelimit-limit');
    expect((await app.inject('/api/auth/me')).headers).toHaveProperty('x-ratelimit-limit');
  });
});

test('without the web app, a page is a 404', async () => {
  const { app } = await stack.startApp();
  const response = await app.inject({ url: '/', headers: { accept: 'text/html' } });
  expect(response.statusCode).toBe(404);
});
