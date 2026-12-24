import { randomInt, randomUUID } from 'node:crypto';
import type { Board, ShareInput, User } from '@canvasly/shared';
import { type BrowserContext, test as base, expect, type Page } from '@playwright/test';
import { INSTANCES, type Instance } from './stack.ts';

export { expect } from '@playwright/test';

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** What the board says for screen readers. */
export const elementCount = (count: number) =>
  `${count} ${count === 1 ? 'element' : 'elements'} on the board`;

/** Someone with a browser of their own, connected to one instance. */
export class Person {
  readonly name: string;
  readonly email: string;
  readonly context: BrowserContext;
  readonly page: Page;
  readonly #origin: string;

  constructor(name: string, { origin }: Instance, context: BrowserContext, page: Page) {
    this.name = name;
    this.email = `${randomUUID()}@example.com`;
    this.context = context;
    this.page = page;
    this.#origin = origin;
  }

  /** Without the interface, for the tests that are about something else. */
  async register(): Promise<this> {
    await this.request<User>('POST', '/auth/register', {
      name: this.name,
      email: this.email,
      password: 'a long password',
    });
    return this;
  }

  /** A new board, shared with others. Returns its id. */
  async createBoard(...members: (readonly [Person, ShareInput['role']])[]): Promise<string> {
    const { id } = await this.request<Board>('POST', '/boards', { title: 'Plans' });
    for (const [{ email }, role] of members)
      await this.request('POST', `/boards/${id}/share`, { email, role });
    return id;
  }

  async request<T>(method: string, path: string, data?: unknown): Promise<T> {
    const response = await this.context.request.fetch(`/api${path}`, {
      method,
      headers: { origin: this.#origin },
      ...(data !== undefined && { data }),
    });
    expect(response.ok(), `${method} ${path}: ${response.status()}`).toBe(true);
    return (response.status() === 204 ? undefined : await response.json()) as T;
  }

  async open(boardId: string): Promise<void> {
    const go = () => this.page.goto(`/boards/${boardId}`);
    // Chrome drops what it is loading when a network of the machine changes, and on Linux starting
    // the containers of an earlier test does that. Any other error is a failure.
    await go().catch((error) => {
      if (!String(error).includes('ERR_NETWORK_CHANGED')) throw error;
      return go();
    });
    await this.expectStatus('Connected');
  }

  /** The visible label, and not the one that is only read aloud. */
  async expectStatus(status: 'Connected' | 'Reconnecting…' | 'Offline'): Promise<void> {
    await expect(this.page.locator('p:not([role])', { hasText: status })).toBeVisible();
  }

  async expectElements(count: number): Promise<void> {
    await expect(this.page.getByText(elementCount(count))).toBeAttached();
  }

  /** The server confirmed every edit: this browser has no mark of an unsent one. See ADR 0008. */
  async expectSent(): Promise<void> {
    await expect
      .poll(() =>
        this.page.evaluate(async () => {
          let marks = 0;
          for (const { name = '' } of await indexedDB.databases()) {
            const db = await new Promise<IDBDatabase>((resolve, reject) => {
              const request = indexedDB.open(name);
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            });
            const keys = await new Promise<IDBValidKey[]>((resolve) => {
              const request = db.transaction('custom').objectStore('custom').getAllKeys();
              request.onsuccess = () => resolve(request.result);
            });
            db.close();
            marks += keys.filter(Array.isArray).length;
          }
          return marks;
        }),
      )
      .toBe(0);
  }

  /** A new rectangle with its corner here. */
  async draw({ x, y }: Point): Promise<void> {
    await this.page.keyboard.press('r');
    await this.page.mouse.click(x, y);
  }

  async drag(from: Point, to: Point): Promise<void> {
    await this.page.mouse.move(from.x, from.y);
    await this.page.mouse.down();
    await this.page.mouse.move(to.x, to.y, { steps: 10 });
    await this.page.mouse.up();
  }

  /** Everything on the board, as this browser has it: what "select all" and "copy" give. */
  async elements(): Promise<unknown[]> {
    await this.page.keyboard.press('Control+a');
    const copied = await this.page.evaluate(() => {
      const clipboardData = new DataTransfer();
      document.body.dispatchEvent(new ClipboardEvent('copy', { clipboardData, bubbles: true }));
      return clipboardData.getData('text/plain');
    });
    await this.page.keyboard.press('Escape');
    if (copied === '') return [];
    const { elements } = JSON.parse(copied) as { elements: { id: string }[] };
    return elements.sort((a, b) => (a.id < b.id ? -1 : 1));
  }
}

/** Both have this many elements, and every property of them is the same. */
export async function expectSameBoard(a: Person, b: Person, count: number): Promise<void> {
  await a.expectElements(count);
  await b.expectElements(count);
  await expect(async () => expect(await a.elements()).toEqual(await b.elements())).toPass({
    timeout: 20_000,
  });
}

interface Fixtures {
  /** Opens a browser for someone on the first or the second instance. */
  arrive: (name: string, instance: 0 | 1) => Promise<Person>;
}

export const test = base.extend<Fixtures>({
  arrive: async ({ browser }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async (name, index) => {
      const instance = INSTANCES[index];
      const context = await browser.newContext({
        baseURL: instance.origin,
        // The sign-up limit is per address, and here everyone would have the same one.
        extraHTTPHeaders: { 'x-forwarded-for': `10.0.${randomInt(256)}.${randomInt(256)}` },
      });
      contexts.push(context);
      return new Person(name, instance, context, await context.newPage());
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
});
