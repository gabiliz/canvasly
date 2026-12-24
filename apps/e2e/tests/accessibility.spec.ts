import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { Page } from '@playwright/test';
import { expect, test } from '../people.ts';

// The unit tests of the web app already use it.
const axePath = createRequire(new URL('../../web/package.json', import.meta.url)).resolve(
  'axe-core',
);

/** The part of axe's results that a failed test shows. */
interface AxeResults {
  violations: { id: string; nodes: { target: unknown[] }[] }[];
}

/** In a real browser, axe also measures contrast. */
async function expectNoViolations(page: Page): Promise<void> {
  // Colors that are still changing, after a new theme, have a contrast that nobody gets to read.
  await page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    await Promise.all(document.getAnimations().map(({ finished }) => finished.catch(() => {})));
  });
  // Not with a script element, which the security policy of the page refuses.
  await page.evaluate(await readFile(axePath, 'utf8'));
  const violations = await page.evaluate(async () => {
    const { axe } = globalThis as unknown as { axe: { run: () => Promise<AxeResults> } };
    return (await axe.run()).violations.map(({ id, nodes }) => ({
      id,
      targets: nodes.map(({ target }) => target.join(' ')),
    }));
  });
  expect(violations).toEqual([]);
}

/** What a screen reader would say about the place of the focus. */
const activeOption = (page: Page) =>
  page.evaluate(() => {
    const id = document.activeElement?.getAttribute('aria-activedescendant');
    return id ? document.getElementById(id)?.textContent : null;
  });

async function tabTo(page: Page, name: string): Promise<void> {
  await expect(async () => {
    await page.keyboard.press('Tab');
    await expect(page.locator(':focus')).toHaveAccessibleName(name, { timeout: 100 });
  }).toPass({ intervals: [0] });
}

test('a board is made with only the keyboard, and someone else gets it', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'viewer']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);
  const { page } = ana;
  const { keyboard } = page;

  // From the toolbar: Enter chooses the tool, and Enter again adds a note and opens its text.
  await tabTo(page, 'Sticky note');
  await keyboard.press('Enter');
  await keyboard.press('Enter');
  await keyboard.type('Plan');
  await keyboard.press('Escape');
  await expect.poll(() => activeOption(page)).toBe('Sticky note “Plan”');

  // Held for a moment, which is one step to undo.
  const left = async () => ((await bruno.elements()) as { x: number }[])[0]?.x;
  await bruno.expectElements(1);
  const start = (await left()) ?? 0;
  await keyboard.down('Alt');
  await keyboard.down('Shift');
  for (let repeat = 0; repeat < 30; repeat++) await keyboard.down('ArrowLeft');
  for (const key of ['ArrowLeft', 'Shift', 'Alt']) await keyboard.up(key);
  await expect.poll(left).toBe(start - 600);
  await page.getByRole('listbox').focus();
  await keyboard.press('Control+z');
  await expect.poll(left).toBe(start);
  await page.getByRole('listbox').focus();
  await keyboard.press('Control+Shift+z');

  await keyboard.press('s');
  await keyboard.press('Enter');
  await keyboard.type('Build');
  await keyboard.press('Escape');
  await keyboard.press('Home');
  await keyboard.press('Shift+End');
  await keyboard.press('a');
  await keyboard.press('Enter');
  await expect
    .poll(() => activeOption(page))
    .toBe('Arrow from sticky note “Plan” to sticky note “Build”');
  await bruno.expectElements(3);

  await expectNoViolations(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectNoViolations(page);

  // A viewer goes through the same list, and the same keys change nothing.
  const before = await ana.elements();
  await tabTo(bruno.page, 'Board elements');
  await bruno.page.keyboard.press('Home');
  await expect.poll(() => activeOption(bruno.page)).toBe('Sticky note “Plan”');
  await expectNoViolations(bruno.page);
  for (const key of ['Alt+ArrowRight', 'Enter', 'Delete', 'r', 'Enter'])
    await bruno.page.keyboard.press(key);
  await expect.poll(() => activeOption(bruno.page)).toBe('Sticky note “Plan”');
  expect(await bruno.elements()).toEqual(before);
});

test('moving the selection does not stop following someone', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'editor']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);
  await ana.draw({ x: 600, y: 300 });
  await ana.page.getByRole('button', { name: '2 people here' }).click();
  await ana.page.getByRole('button', { name: 'Follow Bruno' }).click();
  // The click left the focus on a control, and arrow keys only move things from the board.
  await ana.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const before = await bruno.elements();
  await ana.page.keyboard.press('ArrowRight');
  await expect.poll(() => bruno.elements()).not.toEqual(before);
  await expect(ana.page.getByText('Following Bruno', { exact: true })).toBeVisible();
});
