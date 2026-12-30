import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../people.ts';

const LONG_TITLE = 'Everything we want to finish before the end of the quarter, and who does it';

for (const font of ['Simple', 'By hand', 'Rounded', 'Mono'])
  test(`every control can be reached at any size of the screen, with the font ${font}`, async ({
    arrive,
  }) => {
    const ana = await (await arrive('Ana', 0)).register();
    const bruno = await (await arrive('Bruno', 1)).register();
    const carla = await (await arrive('Carla', 0)).register();
    const boardId = await ana.createBoard([bruno, 'editor'], [carla, 'viewer']);
    await ana.request('PATCH', `/boards/${boardId}`, { title: LONG_TITLE });
    await ana.page.setViewportSize({ width: 360, height: 640 });
    await Promise.all([ana, bruno, carla].map((person) => person.open(boardId)));
    await expect(ana.page.getByRole('button', { name: '3 people here' })).toBeVisible();
    // The font of the board is also the one of the interface, and Mono is much wider.
    await chooseFont(ana.page, font);
    for (const { page } of [ana, carla])
      await expect(page.locator('body')).toHaveAttribute('data-board-font', FONTS[font] ?? '');
    // With something selected, the bar at the bottom has one more button.
    await ana.page.keyboard.press('r');
    await ana.page.keyboard.press('Enter');
    await expect(ana.page.getByRole('button', { name: 'Arrange' })).toBeVisible();
    // And back to the phone, where the toolbar has to give up tools again.
    for (const width of [360, 768, 900, 1024, 1120, 1130, 1280, 360]) {
      await resize(ana.page, width);
      // From 70rem on, all of the tools are in the toolbar.
      if (width >= 1120)
        await expect.soft(ana.page.getByRole('button', { name: /^More tools/ })).toHaveCount(0);
      const buttons = await ana.page.getByRole('button').all();
      expect(buttons.length).toBeGreaterThan(15);
      for (const button of buttons) {
        const name = `${await button.getAttribute('aria-label')} at ${width}`;
        await expect.soft(button, name).toBeInViewport({ ratio: 1 });
        const isOnTop = await button.evaluate((node) => {
          const { x, y, width, height } = node.getBoundingClientRect();
          return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        });
        expect.soft(isOnTop, `${name} is not covered`).toBe(true);
      }
      expect.soft(await overlappingBars(ana.page), `bars at ${width}`).toEqual([]);
      // On a narrow screen, only screen readers have the help for the keyboard.
      if (width > 800) {
        await ana.page.getByRole('listbox', { name: 'Board elements' }).focus();
        const bars = await overlappingBars(ana.page, true);
        expect.soft(bars, `bars at ${width}, with the help`).toEqual([]);
      }
      // A viewer has fewer buttons, so the others are in other places.
      await resize(carla.page, width);
      expect.soft(await overlappingBars(carla.page), `bars of a viewer at ${width}`).toEqual([]);
    }
  });

const FONTS: Record<string, string> = {
  Simple: 'sans',
  'By hand': 'hand',
  Rounded: 'rounded',
  Mono: 'mono',
};

async function chooseFont(page: Page, font: string): Promise<void> {
  await page.getByRole('button', { name: 'Board style' }).click();
  const choices = page.getByRole('group', { name: 'Font' });
  await choices.getByRole('button', { name: font }).click();
  await expect(choices.getByRole('button', { name: font })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // It gave the focus back to its button, where Enter would open it again.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

/** The toolbar measures itself again after the size changes, which takes a frame or two. */
async function resize(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: width < 700 ? 640 : 720 });
  await page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
}

/** The bars around the board that are on top of each other, by their names. */
async function overlappingBars(page: Page, withHelp = false): Promise<string[]> {
  const around = (name: string) => page.getByRole('button', { name }).locator('..');
  const bars = {
    title: page.locator('header'),
    // Also the toolbar of a viewer, who has no tools.
    tools: page.getByRole('button', { name: /^Commands/ }).locator('..'),
    corner: around('Board style'),
    people: around('3 people here'),
    view: page.getByRole('group', { name: 'Zoom' }).locator('..'),
    style: page.getByRole('region', { name: 'Style' }),
    ...(withHelp && { help: page.getByText(/^Arrow keys: go through/) }),
  };
  const boxes = await Promise.all(
    Object.entries(bars).map(async ([name, bar]) => ({
      name,
      // The style panel is only there while something can be styled.
      box: (await bar.count()) ? await bar.boundingBox() : null,
    })),
  );
  return boxes.flatMap(({ name, box: a }, index) =>
    boxes.slice(index + 1).flatMap(({ name: other, box: b }) => {
      const overlap =
        a &&
        b &&
        a.x < b.x + b.width &&
        b.x < a.x + a.width &&
        a.y < b.y + b.height &&
        b.y < a.y + a.height;
      return overlap ? [`${name} and ${other}`] : [];
    }),
  );
}

test('the tools that do not fit on a phone are in a menu, also for the keyboard', async ({
  arrive,
}) => {
  const ana = await (await arrive('Ana', 0)).register();
  await ana.page.setViewportSize({ width: 360, height: 640 });
  await ana.open(await ana.createBoard());
  const { keyboard } = ana.page;
  await ana.page.getByRole('button', { name: 'More tools' }).focus();
  await keyboard.press('Enter');
  const menu = ana.page.getByRole('dialog', { name: 'More tools' });
  await menu.getByRole('button', { name: 'Code' }).focus();
  // Enter chooses the tool, and Enter again uses it.
  await keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await expect(ana.page.getByRole('button', { name: 'More tools, Code selected' })).toBeFocused();
  await keyboard.press('Enter');
  await keyboard.type('go();');
  await keyboard.press('Escape');
  await ana.expectElements(1);
});

/** Heights at which something else is on top of the element. */
const coveredRows = (element: Locator) =>
  element.evaluate(async (node) => {
    // While it appears, it lets what is behind show through.
    await Promise.all(node.getAnimations().map(({ finished }) => finished));
    const { x, y, width, height } = node.getBoundingClientRect();
    const rows = Array.from({ length: 20 }, (_, row) => y + (height * (row + 0.5)) / 20);
    return rows.filter((at) => !node.contains(document.elementFromPoint(x + width * 0.1, at)));
  });

test('the menu of the board style is above the style panel', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  await ana.open(await ana.createBoard());
  await ana.draw({ x: 300, y: 300 });
  await expect(ana.page.getByRole('region', { name: 'Style' })).toBeVisible();
  await ana.page.getByRole('button', { name: 'Board style' }).click();
  expect(await coveredRows(ana.page.getByRole('dialog', { name: 'Board style' }))).toEqual([]);
});

test('nothing covers the look of the board on a phone', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  await ana.page.setViewportSize({ width: 393, height: 659 });
  await ana.open(await ana.createBoard());
  await ana.page.getByRole('button', { name: 'Board style' }).click();
  const menu = ana.page.getByRole('dialog', { name: 'Board style' });
  // The trial checks that a click arrives, after scrolling if it is necessary.
  for (const button of await menu.getByRole('button').all())
    await button.click({ trial: true, timeout: 2_000 });
  expect(await coveredRows(menu)).toEqual([]);
});
