import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, expectSameBoard, type Person, test } from '../people.ts';

/** Three rectangles in a row, which a drag along `y: 300` crosses. */
async function threeInARow(person: Person): Promise<void> {
  for (const x of [300, 500, 700]) await person.draw({ x, y: 300 });
  await person.page.keyboard.press('Escape');
}

test('two people see the same after one of them erases, and undoes it in one step', async ({
  arrive,
}) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'editor']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);
  await threeInARow(ana);
  await expectSameBoard(ana, bruno, 3);

  await ana.page.keyboard.press('e');
  await expect(ana.page.getByRole('button', { name: 'Eraser' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  // Escape keeps everything.
  await ana.page.mouse.move(150, 300);
  await ana.page.mouse.down();
  await ana.page.mouse.move(850, 300, { steps: 5 });
  await ana.page.keyboard.press('Escape');
  await ana.page.mouse.up();
  await ana.expectElements(3);

  // One move from end to end.
  await ana.page.mouse.move(150, 300);
  await ana.page.mouse.down();
  await ana.page.mouse.move(600, 300);
  await ana.page.mouse.up();
  await expect(ana.page.getByRole('status').filter({ hasText: '2 elements erased' })).toHaveCount(
    1,
  );
  await expectSameBoard(ana, bruno, 1);

  await ana.page.keyboard.press('Control+z');
  await expectSameBoard(ana, bruno, 3);
});

test('what someone locks during the gesture stays', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'editor']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);
  await threeInARow(ana);
  await expectSameBoard(ana, bruno, 3);

  await ana.page.keyboard.press('e');
  await ana.page.mouse.move(150, 300);
  await ana.page.mouse.down();
  await ana.page.mouse.move(850, 300, { steps: 10 });
  // The left side of the first rectangle, which Bruno selects by its outline and locks.
  await bruno.page.mouse.click(230, 300);
  await bruno.page.keyboard.press('Control+Shift+l');
  await bruno.expectSent();
  // Time for it to arrive, which nothing on the screen shows while the button is down.
  await ana.page.waitForTimeout(1_000);
  await ana.page.mouse.up();
  await expectSameBoard(ana, bruno, 1);
});

/** Runs a command from the palette, as a person would. */
async function run(page: Page, command: string): Promise<void> {
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search for a command' }).fill(command);
  await page.getByRole('option', { name: command }).click();
}

/** The size and a sum of the pixels, which the clipboard keeps even if it encodes again. */
const describeImage = (page: Page, base64: string | null) =>
  page.evaluate(async (data) => {
    let blob: Blob;
    if (data === null) {
      const [item] = await navigator.clipboard.read();
      if (!item) throw new Error('Nothing on the clipboard');
      blob = await item.getType('image/png');
    } else {
      // The pages only fetch from their own origin, so not from a data URL.
      const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
      blob = new Blob([bytes], { type: 'image/png' });
    }
    const image = await createImageBitmap(blob);
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
    if (!context) throw new Error('No context');
    context.drawImage(image, 0, 0);
    const { data: pixels } = context.getImageData(0, 0, image.width, image.height);
    let sum = 0;
    for (let i = 0; i < pixels.length; i += 4)
      sum = (sum + (pixels[i] ?? 0) * 3 + (pixels[i + 1] ?? 0) * 5 + (pixels[i + 2] ?? 0)) % 1e9;
    return { width: image.width, height: image.height, sum };
  }, base64);

test('a viewer copies the board as the PNG that the export makes', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'viewer']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);
  await threeInARow(ana);
  await bruno.expectElements(3);
  await bruno.context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await expect(bruno.page.getByRole('button', { name: 'Eraser' })).toHaveCount(0);

  await run(bruno.page, 'Copy as image');
  await expect(bruno.page.locator('p:not([role])', { hasText: 'Image copied' })).toBeVisible();
  await expect(bruno.page.getByRole('status').filter({ hasText: 'Image copied' })).toHaveCount(1);
  const copied = await describeImage(bruno.page, null);

  const downloading = bruno.page.waitForEvent('download');
  await run(bruno.page, 'Export as PNG');
  const file = await readFile(await (await downloading).path());
  expect(copied).toEqual(await describeImage(bruno.page, file.toString('base64')));
  expect(copied.width).toBeGreaterThan(1_000);
});
