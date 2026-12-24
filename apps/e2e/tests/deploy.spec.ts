import { expect, test } from '../people.ts';

/** The image that is deployed also serves the web app, with headers that only a browser enforces. */
test('the pages follow their own security policy', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  const refused: string[] = [];
  ana.page.on('console', (message) => {
    if (/content security policy/i.test(message.text())) refused.push(message.text());
  });
  const boardId = await ana.createBoard();
  await ana.open(boardId);
  await ana.draw({ x: 300, y: 300 });
  await ana.expectElements(1);
  await ana.expectSent();
  await ana.page.goto('/bench.html');
  await expect(ana.page.locator('canvas').first()).toBeAttached();
  expect(refused).toEqual([]);
});

test('the application is compressed, and browsers keep it', async ({ arrive }) => {
  const { page } = await arrive('Ana', 0);
  const [script] = await Promise.all([
    page.waitForResponse(/\/assets\/index-.*\.js$/),
    page.goto('/'),
  ]);
  const headers = await script.allHeaders();
  expect(headers['content-encoding']).toBe('gzip');
  expect(headers['cache-control']).toContain('immutable');
});
