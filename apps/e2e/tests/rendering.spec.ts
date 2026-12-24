import { expect, test } from '../people.ts';

/** The tests of the web app have no real canvas, so only these see that something is drawn. */
for (const { name, blocked, workers } of [
  { name: 'draws in a worker', blocked: false, workers: 1 },
  { name: 'draws without the worker when it does not load', blocked: true, workers: 0 },
])
  test(name, async ({ arrive }) => {
    const { page } = await arrive('Ana', 0);
    if (blocked) await page.route(/paint-worker/, (route) => route.abort());
    await page.goto('/demo');
    await expect(page.getByText('0 elements on the board')).toBeAttached();
    await expect.poll(() => page.workers().length).toBe(workers);

    const clip = { x: 400, y: 200, width: 400, height: 300 };
    const empty = await page.screenshot({ clip });
    await page.keyboard.press('r');
    await page.mouse.click(600, 350);
    await expect.poll(async () => (await page.screenshot({ clip })).equals(empty)).toBe(false);
    // And clears it again.
    await page.keyboard.press('Delete');
    await expect.poll(async () => (await page.screenshot({ clip })).equals(empty)).toBe(true);
  });
