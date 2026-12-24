import { randomInt, randomUUID } from 'node:crypto';
import { errorResponseSchema, type User, userSchema } from '@canvasly/shared';
import type { InjectOptions } from 'fastify';
import { expect, vi } from 'vitest';
import { type AccessChange, subscribeToAccessChanges } from '../../src/access.ts';
import type { Deps } from '../../src/deps.ts';
import { ORIGIN, type Stack } from '../stack.ts';

export type App = Awaited<ReturnType<Stack['startApp']>>['app'];
type Response = Awaited<ReturnType<Client['send']>>;

export const PASSWORD = 'correct horse battery';
export const newEmail = () => `${randomUUID()}@example.com`;
const newAddress = () => [10, randomInt(256), randomInt(256), randomInt(256)].join('.');

/** A browser: it keeps cookies and has its own address, so tests do not share rate limits. */
export class Client {
  readonly cookies = new Map<string, string>();
  readonly #app: App;
  readonly #address: string;

  constructor(app: App, address = newAddress()) {
    this.#app = app;
    this.#address = address;
  }

  async send(method: NonNullable<InjectOptions['method']>, url: string, payload?: object) {
    const response = await this.#app.inject({
      method,
      url,
      headers: { origin: ORIGIN },
      cookies: Object.fromEntries(this.cookies),
      remoteAddress: this.#address,
      ...(payload && { payload }),
    });
    for (const { name, value } of response.cookies) {
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
    return response;
  }

  async register(name = 'Ana', email = newEmail()): Promise<User> {
    const body = { email, name, password: PASSWORD };
    const response = await this.send('POST', '/api/auth/register', body);
    expect(response.statusCode).toBe(201);
    return userSchema.parse(response.json());
  }
}

export function expectError(response: Response, status: number, error: string) {
  expect(errorResponseSchema.parse(response.json()).error).toBe(error);
  expect(response.statusCode).toBe(status);
}

/** Collects what another instance hears, with what `read` finds in the database at that moment. */
export async function listen<T>(deps: Deps, read: (change: AccessChange) => Promise<T>) {
  const heard: { change: AccessChange; found: T }[] = [];
  const stop = await subscribeToAccessChanges(deps, (change) => {
    void read(change).then((found) => heard.push({ change, found }));
  });
  return {
    stop,
    async expectNext(change: AccessChange, found: T) {
      await vi.waitFor(() => expect(heard).not.toHaveLength(0));
      expect(heard.shift()).toEqual({ change, found });
    },
  };
}
