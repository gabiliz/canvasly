import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { Page, Response } from '@playwright/test';
import { expect, test } from '../people.ts';

// The unit tests of the web app already use it.
const axePath = createRequire(new URL('../../web/package.json', import.meta.url)).resolve(
  'axe-core',
);
const HEADING = 'Draw it out, together.';

/** In a real browser, axe also measures contrast. */
async function violations(page: Page): Promise<unknown[]> {
  // Not with a script element, which the security policy of the page refuses.
  await page.evaluate(await readFile(axePath, 'utf8'));
  return page.evaluate(async () => {
    const { axe } = globalThis as unknown as {
      axe: { run: () => Promise<{ violations: { id: string }[] }> };
    };
    return (await axe.run()).violations;
  });
}

test('the start page does not download the canvas', async ({ arrive }) => {
  const { page } = await arrive('Ana', 0);
  const scripts: Promise<string>[] = [];
  const fonts: string[] = [];
  const listen = (response: Response) => {
    const type = response.request().resourceType();
    if (type === 'script') scripts.push(response.text());
    if (type === 'font') fonts.push(new URL(response.url()).pathname);
  };
  page.on('response', listen);
  // The name of the list of elements, which only the canvas has.
  const hasCanvas = async () =>
    (await Promise.all(scripts)).some((code) => code.includes('Board elements'));

  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: HEADING })).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  expect(await hasCanvas()).toBe(false);
  expect(fonts).toEqual([expect.stringMatching(/patrick-hand-latin-400-normal.*\.woff2$/)]);

  // The same check finds it where it is needed.
  await page.getByRole('link', { name: 'Try it without an account' }).click();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
  await expect.poll(hasCanvas).toBe(true);
  // Some can still be on the way, and closing the page would fail them.
  page.off('response', listen);
  await Promise.all(scripts);
});

test('the start page can be read in both themes and fits a narrow screen', async ({ arrive }) => {
  const { page } = await arrive('Ana', 0);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: HEADING })).toBeVisible();
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.evaluate(() =>
      Promise.all(document.getAnimations().map(({ finished }) => finished.catch(() => {}))).then(
        () => {},
      ),
    );
    expect(await violations(page), colorScheme).toEqual([]);
  }
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('the start page holds text twice as large on a phone', async ({ arrive }) => {
  const { page } = await arrive('Ana', 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: HEADING })).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
    return document.fonts.ready.then(() => {});
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  // Every link is on the screen, holds its text and covers no other.
  const links = await page.getByRole('link').evaluateAll((nodes) =>
    nodes.map((node) => {
      const { left, right, top, bottom } = node.getBoundingClientRect();
      const isCut = node.scrollWidth > node.clientWidth && node.clientWidth > 0;
      return { name: node.textContent, left, right, top, bottom, isCut };
    }),
  );
  for (const [index, link] of links.entries()) {
    expect(link.left, `${link.name}`).toBeGreaterThanOrEqual(0);
    expect(link.right, `${link.name}`).toBeLessThanOrEqual(390);
    expect(link.isCut, `${link.name}`).toBe(false);
    for (const other of links.slice(index + 1))
      expect(
        link.left < other.right &&
          other.left < link.right &&
          link.top < other.bottom &&
          other.top < link.bottom,
        `${link.name} over ${other.name}`,
      ).toBe(false);
  }
  // The menu makes the header taller, and does not hang out of it.
  const [header, nav] = await Promise.all(
    ['banner', 'navigation'].map((role) =>
      page.getByRole(role as 'banner' | 'navigation').boundingBox(),
    ),
  );
  expect(nav?.height).toBeLessThanOrEqual(header?.height ?? 0);
});
