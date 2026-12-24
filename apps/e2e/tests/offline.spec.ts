import type { Page } from '@playwright/test';
import { elementCount, expect, type Person, test } from '../people.ts';

// The app itself needs a connection to open. These are about what happens to the edits.

/** Tries to close the tab as a person does. Returns whether the browser asked first. */
async function closeTab(page: Page): Promise<boolean> {
  const asked = page.waitForEvent('dialog').then(async (dialog) => {
    await dialog.accept();
    return true;
  });
  const closed = page.waitForEvent('close').then(() => false);
  await page.close({ runBeforeUnload: true });
  return Promise.race([asked, closed]);
}

/** Draws without a connection, and waits until it is on disk. */
async function drawOffline(person: Person, at: { x: number; y: number }): Promise<void> {
  await person.context.setOffline(true);
  await person.expectStatus('Offline');
  await person.draw(at);
  await expect(person.page.getByText(/^Changes are saved on this device/)).toBeVisible();
  await expect.poll(() => canLeave(person.page)).toBe(true);
}

const canLeave = (page: Page) =>
  page.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })));

/** Names of the copies that this browser has. */
const copies = (page: Page) =>
  page.evaluate(async () => (await indexedDB.databases()).map(({ name }) => name));

const visibleCount = (page: Page, count: number) =>
  expect(page.getByText(elementCount(count))).toBeAttached();

test('edits made offline survive closing the tab, and are sent the next time', async ({
  arrive,
}) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'editor']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);
  await ana.draw({ x: 300, y: 300 });
  await bruno.expectElements(1);

  await drawOffline(bruno, { x: 600, y: 300 });
  expect(await closeTab(bruno.page)).toBe(false);
  await bruno.context.setOffline(false);

  // Without an answer on the WebSocket, what is on the screen comes from the disk.
  const next = await bruno.context.newPage();
  await next.routeWebSocket(/\/ws\/boards\//, () => {});
  await next.goto(`/boards/${boardId}`);
  await visibleCount(next, 2);
  await ana.expectElements(1);
  await next.close();

  const last = await bruno.context.newPage();
  await last.goto(`/boards/${boardId}`);
  await visibleCount(last, 2);
  await ana.expectElements(2);
});

test('without storage in the browser, closing the tab asks first', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  await ana.context.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', {
      get: () => {
        throw new DOMException('Blocked', 'SecurityError');
      },
    });
  });
  await ana.open(await ana.createBoard());
  await ana.context.setOffline(true);
  await ana.expectStatus('Offline');
  await ana.draw({ x: 300, y: 300 });
  await expect(ana.page.getByText('Changes will be sent later')).toBeVisible();
  await ana.page.getByRole('link', { name: 'Back to your boards' }).click();
  await expect(ana.page.getByRole('dialog', { name: 'Leave without saving?' })).toBeVisible();
  await ana.page.getByRole('button', { name: 'Stay on the board' }).click();
  expect(await closeTab(ana.page)).toBe(true);
});

test('when the disk fails, closing the tab asks first', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  await ana.context.addInitScript(() => {
    const { add } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.add = function (...values) {
      const request = add.apply(this, values);
      // What the browser does when there is no space left.
      if ('diskIsFull' in window) this.transaction.abort();
      return request;
    };
  });
  await ana.open(await ana.createBoard());
  await drawOffline(ana, { x: 300, y: 300 });
  await ana.page.evaluate(() => Object.assign(window, { diskIsFull: true }));
  await ana.draw({ x: 600, y: 300 });
  await expect(ana.page.getByText('Changes will be sent later')).toBeVisible();
  await ana.expectElements(2);
  expect(await closeTab(ana.page)).toBe(true);
});

test('when another tab deletes the copy, closing the tab asks first', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  await ana.open(await ana.createBoard());
  const other = await ana.context.newPage();
  await other.goto('/');
  await drawOffline(ana, { x: 300, y: 300 });
  const [name = ''] = await copies(other);
  await other.evaluate((copy) => void indexedDB.deleteDatabase(copy), name);
  await expect(ana.page.getByText('Changes will be sent later')).toBeVisible();
  await ana.expectElements(1);
  expect(await closeTab(ana.page)).toBe(true);
});

test('two tabs without a connection keep the edits of both', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  const boardId = await ana.createBoard();
  await ana.open(boardId);
  const other = await ana.context.newPage();
  await other.goto(`/boards/${boardId}`);
  await visibleCount(other, 0);
  await expect(other.locator('p:not([role])', { hasText: 'Connected' })).toBeVisible();

  await drawOffline(ana, { x: 300, y: 300 });
  await other.keyboard.press('r');
  await other.mouse.click(600, 300);
  await visibleCount(other, 1);
  await expect.poll(() => canLeave(other)).toBe(true);
  await Promise.all([ana.page.close(), other.close()]);
  await ana.context.setOffline(false);

  const next = await ana.context.newPage();
  await next.goto(`/boards/${boardId}`);
  await visibleCount(next, 2);
});

test('signing out warns about unsent edits, and leaves nothing for the next account', async ({
  arrive,
}) => {
  const ana = await (await arrive('Ana', 0)).register();
  await ana.open(await ana.createBoard());
  await drawOffline(ana, { x: 300, y: 300 });
  await ana.page.getByRole('link', { name: 'Back to your boards' }).click();
  await ana.page.getByRole('button', { name: 'Sign out' }).click();
  const dialog = ana.page.getByRole('dialog', { name: 'Sign out and lose changes?' });
  await expect(dialog).toContainText('“Plans”');
  await ana.context.setOffline(false);
  expect(await copies(ana.page)).toHaveLength(1);
  await dialog.getByRole('button', { name: 'Sign out anyway' }).click();
  await expect(ana.page.getByRole('link', { name: 'Sign in' })).toBeVisible();
  expect(await copies(ana.page)).toEqual([]);
});

test('access removed while away: says so, and discarding deletes the copy', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'editor']);
  await bruno.open(boardId);
  await drawOffline(bruno, { x: 300, y: 300 });
  await bruno.page.getByRole('link', { name: 'Back to your boards' }).click();
  const { id } = await bruno.request<{ id: string }>('GET', '/auth/me');
  await ana.request('DELETE', `/boards/${boardId}/members/${id}`);
  await bruno.context.setOffline(false);

  await bruno.page.goto(`/boards/${boardId}`);
  await expect(bruno.page.getByRole('alert')).toContainText('This board was deleted');
  await bruno.expectElements(1);
  await bruno.page.getByRole('button', { name: 'Discard my last changes' }).click();
  await expect(bruno.page.getByRole('heading', { name: 'Board not found' })).toBeVisible();
  expect(await copies(bruno.page)).toEqual([]);
});
