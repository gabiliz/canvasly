import { userSchema } from '@canvasly/shared';
import { hash } from 'argon2';
import { decodeJwt } from 'jose';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { ACCESS_COOKIE, signAccessToken } from '../../src/access.ts';
import { REFRESH_COOKIE } from '../../src/accounts/auth.ts';
import { buildApp } from '../../src/app.ts';
import type { Deps } from '../../src/deps.ts';
import { type Stack, startStack } from '../stack.ts';
import { type App, Client, expectError, listen, newEmail, PASSWORD } from './client.ts';

/** The minimum that OWASP recommends. */
const CURRENT_HASH = /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/;

let stack: Stack;
let app: App;
let deps: Deps;
beforeAll(async () => {
  stack = await startStack();
  ({ app, deps } = await stack.startApp());
});
afterAll(() => stack.stop());

const cookie = (client: Client, name: string) => {
  const value = client.cookies.get(name);
  if (!value) throw new Error(`No ${name} cookie`);
  return value;
};
const sessionOf = (client: Client) => {
  const id = String(decodeJwt(cookie(client, ACCESS_COOKIE)).sid);
  return deps.db.session.findUnique({ where: { id } });
};
const sessionIdOf = async (client: Client) => (await sessionOf(client))?.id ?? '';
const setRotatedAgo = async (client: Client, seconds: number) =>
  deps.db.session.update({
    where: { id: await sessionIdOf(client) },
    data: { rotatedAt: new Date(Date.now() - seconds * 1000) },
  });
/** The same browser as it was: what a slower tab, or someone who copied the cookies, would send. */
const copyOf = (client: Client) => {
  const copy = new Client(app);
  for (const [name, value] of client.cookies) copy.cookies.set(name, value);
  return copy;
};

describe('register', () => {
  test('creates the user, signs them in and stores only hashes', async () => {
    const client = new Client(app);
    const response = await client.send('POST', '/api/auth/register', {
      email: ' Ana.Register@Example.com ',
      name: 'Ana',
      password: PASSWORD,
    });
    expect(response.statusCode).toBe(201);
    const user = userSchema.strict().parse(response.json());
    expect(user).toMatchObject({ email: 'ana.register@example.com', name: 'Ana' });
    expect((await client.send('GET', '/api/auth/me')).json()).toEqual(user);

    const saved = await deps.db.user.findUniqueOrThrow({
      where: { id: user.id },
      include: { sessions: true },
    });
    expect(saved.passwordHash).toMatch(CURRENT_HASH);
    const [, secret = ''] = cookie(client, REFRESH_COOKIE).split('.');
    expect(Buffer.from(secret, 'base64url')).toHaveLength(32);
    expect(JSON.stringify(saved)).not.toContain(secret);
  });

  test('sets the cookies the contract describes', async () => {
    const body = () => ({ email: newEmail(), name: 'Ana', password: PASSWORD });
    const http = await new Client(app).send('POST', '/api/auth/register', body());
    const shared = { httpOnly: true, sameSite: 'Lax' };
    const access = { ...shared, name: ACCESS_COOKIE, path: '/', maxAge: 15 * 60 };
    const refresh = { ...shared, name: REFRESH_COOKIE, path: '/api/auth', maxAge: 30 * 86_400 };
    expect(http.cookies).toMatchObject([access, refresh]);
    expect(http.cookies.some(({ secure }) => secure)).toBe(false);

    const origin = 'https://canvasly.example';
    const secureApp = await buildApp({
      ...deps,
      config: { ...deps.config, PUBLIC_ORIGIN: origin },
    });
    const https = await secureApp.inject({
      method: 'POST',
      url: '/api/auth/register',
      headers: { origin },
      payload: body(),
    });
    await secureApp.close();
    expect(https.cookies).toMatchObject([
      { ...access, secure: true },
      { ...refresh, secure: true },
    ]);
  });

  test('an email can only be used once, even by simultaneous requests', async () => {
    const email = newEmail();
    const register = (address: string) =>
      new Client(app).send('POST', '/api/auth/register', {
        email: address,
        name: 'Ana',
        password: PASSWORD,
      });
    const responses = await Promise.all([register(email), register(email), register(email)]);
    expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([201, 409, 409]);
    const refused = await register(email.toUpperCase());
    expectError(refused, 409, 'email_taken');
    expect(refused.cookies).toEqual([]);
  });

  test('refuses an invalid body', async () => {
    const client = new Client(app);
    const short = { email: newEmail(), name: 'Ana', password: 'short' };
    expectError(await client.send('POST', '/api/auth/register', short), 400, 'invalid_request');
    expectError(await client.send('POST', '/api/auth/register'), 400, 'invalid_request');
  });
});

describe('login', () => {
  test('signs in with the right password, in any case of the email', async () => {
    const user = await new Client(app).register();
    const client = new Client(app);
    const body = { email: user.email.toUpperCase(), password: PASSWORD };
    const response = await client.send('POST', '/api/auth/login', body);
    expect(response.statusCode).toBe(200);
    expect(userSchema.strict().parse(response.json())).toEqual(user);
    expect((await client.send('GET', '/api/auth/me')).json()).toEqual(user);
  });

  test('replaces a hash of another cost, only when the password is right', async () => {
    const { id, email } = await new Client(app).register();
    const old = await hash(PASSWORD, { memoryCost: 65_536, timeCost: 3, parallelism: 4 });
    await deps.db.user.update({ where: { id }, data: { passwordHash: old } });
    const login = async (password: string) => {
      const { statusCode } = await new Client(app).send('POST', '/api/auth/login', {
        email,
        password,
      });
      const { passwordHash } = await deps.db.user.findUniqueOrThrow({ where: { id } });
      return { statusCode, passwordHash };
    };

    expect(await login('not the password')).toEqual({ statusCode: 401, passwordHash: old });
    const first = await login(PASSWORD);
    expect(first).toEqual({ statusCode: 200, passwordHash: expect.stringMatching(CURRENT_HASH) });
    // The new hash works, and is not replaced again.
    expect(await login(PASSWORD)).toEqual(first);
  });

  test('does not reveal whether the email exists, by the answer or by the time', async () => {
    const { email } = await new Client(app).register();
    const client = new Client(app);
    const attempt = async (address: string) => {
      const start = performance.now();
      const body = { email: address, password: 'not the password' };
      const response = await client.send('POST', '/api/auth/login', body);
      return { response, ms: performance.now() - start };
    };
    const known: number[] = [];
    const unknown: number[] = [];
    for (let i = 0; i < 5; i++) {
      const wrongPassword = await attempt(email);
      const wrongEmail = await attempt(newEmail());
      expectError(wrongPassword.response, 401, 'invalid_credentials');
      expect(wrongPassword.response.cookies).toEqual([]);
      expect(wrongEmail.response.statusCode).toBe(401);
      expect(wrongEmail.response.body).toBe(wrongPassword.response.body);
      known.push(wrongPassword.ms);
      unknown.push(wrongEmail.ms);
    }
    // Without the hash check, an unknown email answers many times faster. The margin is for slow CI.
    expect(Math.min(...unknown)).toBeGreaterThan(Math.min(...known) / 2);
  });

  test('refuses an invalid body', async () => {
    const response = await new Client(app).send('POST', '/api/auth/login', { email: 'ana' });
    expectError(response, 400, 'invalid_request');
  });
});

describe('refresh', () => {
  test('replaces both tokens and works without an access token', async () => {
    const client = new Client(app);
    const user = await client.register();
    const old = cookie(client, REFRESH_COOKIE);
    client.cookies.delete(ACCESS_COOKIE);
    const response = await client.send('POST', '/api/auth/refresh');
    expect(response.statusCode).toBe(200);
    expect(userSchema.strict().parse(response.json())).toEqual(user);
    expect(cookie(client, REFRESH_COOKIE)).not.toBe(old);
    expect((await client.send('GET', '/api/auth/me')).statusCode).toBe(200);
    expect((await client.send('POST', '/api/auth/refresh')).statusCode).toBe(200);
  });

  test('simultaneous requests all succeed, and only one rotates the token', async () => {
    const client = new Client(app);
    await client.register();
    const tabs = Array.from({ length: 5 }, () => copyOf(client));
    const responses = await Promise.all(tabs.map((tab) => tab.send('POST', '/api/auth/refresh')));
    expect(responses.map(({ statusCode }) => statusCode)).toEqual([200, 200, 200, 200, 200]);
    const rotated = responses.flatMap(({ cookies }) =>
      cookies.filter(({ name }) => name === REFRESH_COOKIE),
    );
    expect(rotated).toHaveLength(1);
    client.cookies.set(REFRESH_COOKIE, rotated[0]?.value ?? '');
    expect((await client.send('POST', '/api/auth/refresh')).statusCode).toBe(200);
  });

  test('the previous token works for 30 seconds, and using it later ends the session', async () => {
    const client = new Client(app);
    await client.register();
    const thief = copyOf(client);
    await client.send('POST', '/api/auth/refresh');
    const sessionId = await sessionIdOf(client);

    await setRotatedAgo(client, 25);
    expect((await thief.send('POST', '/api/auth/refresh')).statusCode).toBe(200);
    expect((await client.send('GET', '/api/auth/me')).statusCode).toBe(200);

    await setRotatedAgo(client, 31);
    const other = await stack.startApp();
    const changes = await listen(other.deps, () => sessionOf(client));
    expectError(await thief.send('POST', '/api/auth/refresh'), 401, 'unauthenticated');
    await changes.expectNext({ sessionId }, null);
    await changes.stop();
    expectError(await client.send('GET', '/api/auth/me'), 401, 'unauthenticated');
    expectError(await client.send('POST', '/api/auth/refresh'), 401, 'unauthenticated');
  });

  test('a token from before the previous one ends the session', async () => {
    const client = new Client(app);
    await client.register();
    const thief = copyOf(client);
    await client.send('POST', '/api/auth/refresh');
    await client.send('POST', '/api/auth/refresh');
    expectError(await thief.send('POST', '/api/auth/refresh'), 401, 'unauthenticated');
    expect(await sessionOf(client)).toBeNull();
  });

  test('an expired session cannot be renewed or used', async () => {
    const client = new Client(app);
    await client.register();
    await deps.db.session.update({
      where: { id: await sessionIdOf(client) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expectError(await client.send('GET', '/api/auth/me'), 401, 'unauthenticated');
    expectError(await client.send('POST', '/api/auth/refresh'), 401, 'unauthenticated');
  });

  test('refuses a missing or malformed token', async () => {
    const client = new Client(app);
    expectError(await client.send('POST', '/api/auth/refresh'), 401, 'unauthenticated');
    client.cookies.set(REFRESH_COOKIE, 'not-a-token');
    expectError(await client.send('POST', '/api/auth/refresh'), 401, 'unauthenticated');
  });
});

describe('logout', () => {
  test('ends only this session, at once, and tells the other instances', async () => {
    const client = new Client(app);
    const { email } = await client.register();
    const elsewhere = new Client(app);
    await elsewhere.send('POST', '/api/auth/login', { email, password: PASSWORD });
    const copy = copyOf(client);
    const sessionId = await sessionIdOf(client);

    const other = await stack.startApp();
    const changes = await listen(other.deps, () => sessionOf(copy));
    const response = await client.send('POST', '/api/auth/logout');
    expect(response.statusCode).toBe(204);
    expect(client.cookies.size).toBe(0);
    // A browser only drops a cookie when the path is the one it was set with.
    expect(response.cookies).toMatchObject([
      { name: ACCESS_COOKIE, value: '', path: '/' },
      { name: REFRESH_COOKIE, value: '', path: '/api/auth' },
    ]);
    await changes.expectNext({ sessionId }, null);
    await changes.stop();

    expectError(await copy.send('GET', '/api/auth/me'), 401, 'unauthenticated');
    expectError(await copy.send('POST', '/api/auth/refresh'), 401, 'unauthenticated');
    expect((await elsewhere.send('GET', '/api/auth/me')).statusCode).toBe(200);
  });

  test.each([ACCESS_COOKIE, REFRESH_COOKIE])('works with only %s', async (name) => {
    const client = new Client(app);
    await client.register();
    const only = new Client(app);
    only.cookies.set(name, cookie(client, name));
    expect((await only.send('POST', '/api/auth/logout')).statusCode).toBe(204);
    expect(await sessionOf(client)).toBeNull();
  });

  test('answers 204 when nobody is signed in', async () => {
    expect((await new Client(app).send('POST', '/api/auth/logout')).statusCode).toBe(204);
  });
});

describe('me', () => {
  test('refuses a missing token, a forged one and one for another user', async () => {
    const client = new Client(app);
    expectError(await client.send('GET', '/api/auth/me'), 401, 'unauthenticated');

    const victim = await new Client(app).register();
    await client.register();
    const identity = { userId: victim.id, sessionId: await sessionIdOf(client) };
    client.cookies.set(ACCESS_COOKIE, await signAccessToken(deps, identity));
    expectError(await client.send('GET', '/api/auth/me'), 401, 'unauthenticated');

    const forger = { ...deps, config: { ...deps.config, JWT_SECRET: 'x'.repeat(32) } };
    client.cookies.set(ACCESS_COOKIE, await signAccessToken(forger, identity));
    expectError(await client.send('GET', '/api/auth/me'), 401, 'unauthenticated');
  });
});

test.each([
  ['register', 10],
  ['login', 20],
  ['refresh', 60],
])('%s allows %i requests a minute from one address', async (route, max) => {
  const client = new Client(app, `192.0.2.${max}`);
  const url = `/api/auth/${route}`;
  for (let i = 0; i < max; i++)
    expect((await client.send('POST', url, {})).statusCode).not.toBe(429);
  const refused = await client.send('POST', url, {});
  expectError(refused, 429, 'rate_limited');
  expect(refused.headers['cache-control']).toBe('no-store');
  // Neither another address nor the rest of the API is affected.
  expect((await new Client(app).send('POST', url, {})).statusCode).not.toBe(429);
  expect((await client.send('GET', '/api/auth/me')).statusCode).toBe(401);
});

test('no answer under /api can be cached', async () => {
  const client = new Client(app);
  await client.register();
  const wrongOrigin = app.inject({ method: 'POST', url: '/api/boards' });
  const responses = await Promise.all([
    client.send('GET', '/api/auth/me'),
    new Client(app).send('GET', '/api/auth/me'),
    client.send('GET', '/api/boards'),
    client.send('GET', '/api/nothing-here'),
    wrongOrigin,
  ]);
  expect(responses.map(({ statusCode }) => statusCode)).toEqual([200, 401, 200, 404, 403]);
  for (const { headers } of responses) expect(headers['cache-control']).toBe('no-store');
});
