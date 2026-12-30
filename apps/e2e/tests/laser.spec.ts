import type { Page } from '@playwright/test';
import { expect, type Person, test } from '../people.ts';

/** The trails on the board, of this person and of the others. Both are the only SVGs with a color. */
const trails = (page: Page) => page.locator('main svg[style*="color"]');

/** Where the trail ends on the screen, or `null` without one. */
const endOf = (page: Page) =>
  trails(page).evaluateAll(([trail]) => {
    const path = trail?.lastElementChild?.getAttribute('d');
    const [x, y] =
      path
        ?.match(/(-?[\d.]+) (-?[\d.]+)$/)
        ?.slice(1)
        .map(Number) ?? [];
    return x === undefined || y === undefined ? null : { x, y };
  });

/** Turns in circles for this long, with a move on every frame, and leaves the button down. */
async function turn({ page }: Person, duration: number): Promise<void> {
  const end = Date.now() + duration;
  for (let step = 0; Date.now() < end; step++) {
    const angle = step / 6;
    await page.mouse.move(600 + 150 * Math.cos(angle), 350 + 150 * Math.sin(angle));
  }
}

test('two people on two instances see a trail that goes away for both', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'viewer']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);
  await ana.draw({ x: 600, y: 350 });
  await bruno.expectElements(1);
  await ana.expectSent();
  const before = await ana.elements();
  await expect(bruno.page.getByRole('button', { name: 'Laser pointer' })).toHaveCount(0);
  // With a zoom of their own, around the middle of the screen, which both have at the same place.
  await bruno.page.getByRole('button', { name: 'Zoom out' }).click();
  await expect(bruno.page.getByText('80%')).toBeVisible();

  await ana.page.keyboard.press('k');
  const tool = ana.page.getByRole('button', { name: 'Laser pointer' });
  await expect(tool).toHaveAttribute('aria-pressed', 'true');
  await ana.page.mouse.move(600, 350);
  await ana.page.mouse.down();
  const { width, height } = ana.page.viewportSize() ?? { width: 0, height: 0 };
  const there = {
    x: width / 2 + (800 - width / 2) * 0.8,
    y: height / 2 + (200 - height / 2) * 0.8,
  };
  await expect(async () => {
    await turn(ana, 200);
    await ana.page.mouse.move(800, 200);
    expect(await endOf(ana.page)).toEqual({ x: 800, y: 200 });
    // The last point takes a moment to arrive, and stays for less than a second.
    await expect
      .poll(
        async () => {
          const end = await endOf(bruno.page);
          return end ? Math.hypot(end.x - there.x, end.y - there.y) : Number.POSITIVE_INFINITY;
        },
        { timeout: 800, intervals: [20] },
      )
      .toBeLessThan(1);
  }).toPass();
  const [mine, theirs] = await Promise.all(
    [ana, bruno].map(async ({ page }) => {
      await turn(ana, 100);
      return trails(page).first().getAttribute('style');
    }),
  );
  expect(mine).toMatch(/color/);
  expect(theirs).toBe(mine);

  // The button is still down, and the pointer is still.
  await Promise.all([ana, bruno].map(({ page }) => expect(trails(page)).toHaveCount(0)));
  await ana.page.mouse.up();
  await expect(tool).toHaveAttribute('aria-pressed', 'true');
  expect(await ana.elements()).toEqual(before);
  await ana.expectSent();
});

test('the trail of someone who leaves in the middle goes away', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'editor']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);
  await ana.page.keyboard.press('k');
  await ana.page.mouse.move(600, 350);
  await ana.page.mouse.down();
  await Promise.all([turn(ana, 1_000), expect(trails(bruno.page)).toHaveCount(1)]);
  await ana.page.close();
  await expect(trails(bruno.page)).toHaveCount(0);
  await expect(bruno.page.getByRole('button', { name: '1 person here' })).toBeVisible();
});

test('drawing fast stays far from the limit of messages', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  const sent: number[] = [];
  ana.page.on('websocket', (socket) => {
    if (socket.url().includes('/ws/boards/'))
      socket.on('framesent', ({ payload }) => sent.push(payload.length));
  });
  await ana.open(await ana.createBoard());
  await ana.page.keyboard.press('k');
  await ana.page.mouse.move(600, 350);
  await ana.page.mouse.down();
  await turn(ana, 1_000);
  sent.length = 0;
  await turn(ana, 3_000);
  const perSecond = sent.length / 3;
  const bytes = sent.reduce((sum, size) => sum + size, 0) / 3;
  test.info().annotations.push({
    type: 'laser',
    description: `${perSecond.toFixed(1)} messages and ${Math.round(bytes)} bytes per second`,
  });
  expect(sent.length).toBeGreaterThan(0);
  expect(perSecond).toBeLessThan(25);
  expect(bytes).toBeLessThan(30_000);
  await ana.expectStatus('Connected');
});

test('it also works in the demo, and with less motion it does not fade', async ({ arrive }) => {
  const ana = await arrive('Ana', 0);
  await ana.page.goto('/demo');
  // Nobody else has a color to give it.
  const trail = ana.page.locator('main canvas + svg');
  const widths = () =>
    trail
      .locator('path')
      .evaluateAll((paths) => paths.map((path) => Number(path.getAttribute('stroke-width'))));
  await ana.page.getByRole('button', { name: 'Laser pointer' }).click();
  await ana.page.mouse.move(600, 350);
  await ana.page.mouse.down();
  await turn(ana, 300);
  const fading = await widths();
  expect(fading.length).toBeGreaterThan(2);
  expect(fading[0]).toBeLessThan(fading.at(-1) ?? 0);
  await ana.page.emulateMedia({ reducedMotion: 'reduce' });
  await turn(ana, 300);
  expect(new Set(await widths())).toEqual(new Set([6]));
  await ana.page.mouse.up();
  await expect(trail).toHaveCount(0);
  await expect(ana.page.getByText('0 elements on the board')).toBeAttached();
});
