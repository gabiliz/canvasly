import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { expect, expectSameBoard, type Person, type Point, test } from '../people.ts';

const look = ({ page }: Person) => page.getByRole('button', { name: 'Board style' });

/** The color that the board has behind its canvas. */
const background = ({ page }: Person) =>
  page
    .getByRole('img', { name: 'Whiteboard' })
    .evaluate(
      (canvas) => getComputedStyle(canvas.parentElement?.parentElement as Element).backgroundColor,
    );

test('two people see the same look, styles and code', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'editor']);
  const errors: string[] = [];
  for (const { page } of [ana, bruno]) {
    page.on('pageerror', ({ message }) => errors.push(message));
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  }
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);

  await look(ana).click();
  await ana.page.getByRole('button', { name: 'Cutting mat' }).click();
  await ana.page
    .getByRole('group', { name: 'Font' })
    .getByRole('button', { name: 'By hand' })
    .click();
  await ana.page.keyboard.press('Escape');
  await expect.poll(() => background(bruno)).toBe('rgb(15, 102, 89)');
  await expect(bruno.page.getByRole('button', { name: 'Grid' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  // Also the font of the interface, which each browser loads for itself.
  await expect
    .poll(() => bruno.page.evaluate(() => document.fonts.check('16px "Patrick Hand"')))
    .toBe(true);

  await bruno.page.keyboard.press('c');
  await bruno.page.mouse.click(300, 300);
  await bruno.page.keyboard.type('if (ready) {\n');
  await bruno.page.keyboard.press('Tab');
  await bruno.page.keyboard.type('go();\n');
  // Enter kept the two spaces.
  await expect(bruno.page.getByRole('textbox', { name: 'Code' })).toHaveValue(
    'if (ready) {\n  go();\n  ',
  );
  await bruno.page.keyboard.press('Escape');

  await ana.draw({ x: 800, y: 500 });
  const style = ana.page.getByRole('region', { name: 'Style' });
  await style.getByRole('group', { name: 'Fill' }).getByRole('button', { name: 'No fill' }).click();
  await expectSameBoard(ana, bruno, 2);
  const elements = (await bruno.elements()) as { type: string }[];
  expect(elements).toContainEqual(expect.objectContaining({ type: 'rectangle', fill: 'none' }));
  expect(elements).toContainEqual(
    expect.objectContaining({ type: 'code', language: 'typescript', theme: 'dark' }),
  );
  // The content security policy of the server allows the fonts and the worker.
  expect(errors).toEqual([]);
});

test('each choice of corners changes the interface', async ({ arrive }) => {
  // Not one from the interface, nor the demo, which start in Studio.
  const ana = await (await arrive('Ana', 0)).register();
  await ana.open(await ana.createBoard());
  await look(ana).click();
  const menu = ana.page.getByRole('dialog', { name: 'Board style' });
  const corners = menu.getByRole('group', { name: 'Corners' });
  const pressed = corners.getByRole('button', { pressed: true });
  // Nobody chose, so the interface has the corners of the theme and no choice is marked.
  await expect(menu).toHaveCSS('border-radius', '12px');
  await expect(pressed).toHaveCount(0);
  for (const [name, radius] of [
    ['Round', '21px'],
    ['Soft', '12px'],
    ['Square', '0px'],
  ] as const) {
    await corners.getByRole('button', { name }).click();
    await expect(menu).toHaveCSS('border-radius', radius);
    await expect(pressed).toHaveText(name);
  }
  await ana.page.keyboard.press('Escape');
  const toolbar = ana.page.getByRole('group', { name: 'Tools' }).locator('..');
  await expect(toolbar).toHaveCSS('border-radius', '0px');
  const undo = ana.page.getByRole('button', { name: 'Undo' });
  for (const radius of ['12px', '21px', '12px']) {
    await undo.click();
    await expect(toolbar).toHaveCSS('border-radius', radius);
  }
  await look(ana).click();
  await expect(menu).toBeVisible();
  await expect(pressed).toHaveCount(0);
});

const option = ({ page }: Person, group: string, name: string) =>
  page.getByRole('group', { name: group }).getByRole('button', { name });

test('a new board starts in Studio for everyone, and stays as people leave it', async ({
  arrive,
}) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  await ana.page.goto('/');
  await ana.page.getByRole('button', { name: 'New board' }).click();
  await ana.page.getByLabel(/Title/).fill('Plans');
  await ana.page.getByRole('button', { name: 'Create' }).click();
  await ana.expectStatus('Connected');
  await expect.poll(() => background(ana)).toBe('rgb(251, 252, 251)');
  await expect(ana.page.getByRole('button', { name: 'Undo' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await ana.expectSent();
  const boardId = new URL(ana.page.url()).pathname.split('/').at(-1) as string;
  await ana.request('POST', `/boards/${boardId}/share`, { email: bruno.email, role: 'editor' });
  await bruno.open(boardId);
  await expect.poll(() => background(bruno)).toBe('rgb(251, 252, 251)');
  await look(bruno).click();
  await expect(option(bruno, 'Look', 'Studio')).toHaveAttribute('aria-pressed', 'true');

  await option(bruno, 'Look', 'Blueprint').click();
  await expect.poll(() => background(ana)).toBe('rgb(23, 58, 99)');
  await bruno.expectSent();
  await ana.page.reload();
  await ana.expectStatus('Connected');
  await expect.poll(() => background(ana)).toBe('rgb(23, 58, 99)');
  await look(ana).click();
  await expect(option(ana, 'Look', 'Blueprint')).toHaveAttribute('aria-pressed', 'true');
});

test('a look changes the default colors for both people, and never a chosen one', async ({
  arrive,
}) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'editor']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);
  type Box = { x: number; fill: string; stroke: string };
  /** From left to right: the one that Ana left alone, and the one that she colored. */
  const boxes = async (person: Person) =>
    ((await person.elements()) as Box[])
      .sort((a, b) => a.x - b.x)
      .map(({ fill, stroke }) => ({ fill, stroke }));
  const expectBoxes = (left: Omit<Box, 'x'>, right: Omit<Box, 'x'>) =>
    expect(async () => {
      for (const person of [ana, bruno]) expect(await boxes(person)).toEqual([left, right]);
    }).toPass({ timeout: 20_000 });
  const old = { fill: '#bfdbfe', stroke: '#2563eb' };
  const inMat = { fill: '#1c7a6b', stroke: '#f4fbf8' };
  const inStudio = { fill: '#d5efe6', stroke: '#14231f' };

  await ana.draw({ x: 300, y: 300 });
  await ana.draw({ x: 700, y: 300 });
  const style = ana.page.getByRole('region', { name: 'Style' });
  await style.getByRole('group', { name: 'Fill' }).getByRole('button', { name: 'Red' }).click();
  const fill = '#fecaca';
  await expectBoxes(old, { ...old, fill });

  await look(bruno).click();
  await option(bruno, 'Look', 'Cutting mat').click();
  await bruno.page.keyboard.press('Escape');
  await expectBoxes(inMat, { ...inMat, fill });

  // Two quick clicks. The first look has to load its font, and must not win by ending later.
  let sendFont = () => {};
  const waiting = new Promise<void>((resolve) => {
    sendFont = resolve;
  });
  await bruno.page.route(/patrick-hand/, async (route) => {
    await waiting;
    await route.continue();
  });
  await look(bruno).click();
  const asked = bruno.page.waitForRequest(/patrick-hand/);
  await option(bruno, 'Look', 'Notebook').click();
  await asked;
  await option(bruno, 'Look', 'Studio').click();
  const arrived = bruno.page.waitForResponse(/patrick-hand/);
  sendFont();
  await arrived;
  await bruno.page.evaluate(() => document.fonts.ready);
  await bruno.page.keyboard.press('Escape');
  await expectBoxes(inStudio, { ...inStudio, fill });
  await expect.poll(() => background(ana)).toBe('rgb(251, 252, 251)');

  // Each look was one step.
  await bruno.page.keyboard.press('Control+z');
  await expectBoxes(inMat, { ...inMat, fill });
  await bruno.page.keyboard.press('Control+z');
  await expectBoxes(old, { ...old, fill });
  await expect(bruno.page.getByRole('button', { name: 'Undo' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
});

test('a board from before the looks does not get one by being opened', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  await ana.open(await ana.createBoard());
  await look(ana).click();
  const looks = ana.page.getByRole('group', { name: 'Look' });
  await expect(looks.getByRole('button')).toHaveCount(6);
  await expect(looks.getByRole('button', { pressed: true })).toHaveCount(0);
  await expect(option(ana, 'Grid', 'None')).toHaveAttribute('aria-pressed', 'true');
});

test('Mono is loaded only when a board uses it, and goes with an exported file', async ({
  arrive,
}) => {
  const ana = await arrive('Ana', 0);
  const mono: string[] = [];
  ana.page.on('request', (request) => {
    if (request.url().includes('jetbrains-mono')) mono.push(request.url());
  });
  await ana.page.goto('/demo?elements=5');
  await look(ana).click();
  await option(ana, 'Font', 'Rounded').click();
  await expect(option(ana, 'Font', 'Rounded')).toHaveAttribute('aria-pressed', 'true');
  expect(mono).toEqual([]);
  await option(ana, 'Look', 'Blueprint').click();
  await expect(ana.page.locator('body')).toHaveCSS('font-family', /^"JetBrains Mono"/);
  expect(await ana.page.evaluate(() => document.fonts.check('16px "JetBrains Mono"'))).toBe(true);
  expect(mono.length).toBeGreaterThan(0);

  await ana.page.keyboard.press('Escape');
  await ana.page.keyboard.press('Control+k');
  await ana.page.getByRole('combobox', { name: 'Search for a command' }).fill('Export as SVG');
  const download = ana.page.waitForEvent('download');
  await ana.page.getByRole('option', { name: 'Export as SVG' }).click();
  const svg = await readFile(await (await download).path(), 'utf8');
  expect(svg).toContain('@font-face{font-family:"JetBrains Mono";src:url(data:font/woff2;base64,');
});

test('the look is chosen with only the keyboard, and closing gives the focus back', async ({
  arrive,
}) => {
  const ana = await arrive('Ana', 0);
  await ana.page.goto('/demo');
  const { keyboard } = ana.page;
  await look(ana).focus();
  await keyboard.press('Enter');
  const focused = ana.page.locator(':focus');
  const tabTo = (name: string) =>
    expect(async () => {
      await keyboard.press('Tab');
      await expect(focused).toHaveText(name, { timeout: 100 });
    }).toPass({ intervals: [0], timeout: 10_000 });
  await tabTo('Stickers');
  await keyboard.press('Enter');
  await expect(option(ana, 'Look', 'Stickers')).toHaveAttribute('aria-pressed', 'true');
  await tabTo('Ruled');
  await keyboard.press('Space');
  await expect(option(ana, 'Grid', 'Ruled')).toHaveAttribute('aria-pressed', 'true');
  await expect(option(ana, 'Look', 'Stickers')).toHaveAttribute('aria-pressed', 'false');
  await expect(ana.page.getByRole('group', { name: 'Grid color' })).toBeHidden();
  await tabTo('More colors');
  await keyboard.press('Enter');
  await expect(ana.page.getByRole('group', { name: 'Grid color' })).toBeVisible();
  await keyboard.press('Escape');
  await expect(look(ana)).toBeFocused();
});

// The unit tests of the web app already use it.
const axePath = createRequire(new URL('../../web/package.json', import.meta.url)).resolve(
  'axe-core',
);

test('axe finds nothing in the menu, in any look, light or dark', async ({ arrive }) => {
  const ana = await arrive('Ana', 0);
  const { page } = ana;
  await page.goto('/demo');
  await look(ana).click();
  await page.evaluate(await readFile(axePath, 'utf8'));
  await page.getByText('More colors').click();
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    for (const name of [
      'Studio',
      'Notebook',
      'Cutting mat',
      'Blueprint',
      'Chalkboard',
      'Stickers',
    ]) {
      await option(ana, 'Look', name).click();
      await expect(option(ana, 'Look', name)).toHaveAttribute('aria-pressed', 'true');
      const violations = await page.evaluate(async () => {
        await new Promise(requestAnimationFrame);
        // Colors that are still changing have a contrast that nobody gets to read.
        await Promise.all(document.getAnimations().map(({ finished }) => finished.catch(() => {})));
        const { axe } = globalThis as unknown as {
          axe: { run: (where: string) => Promise<{ violations: { id: string }[] }> };
        };
        return (await axe.run('[role="dialog"]')).violations.map(({ id }) => id);
      });
      expect(violations, `${name}, ${colorScheme}`).toEqual([]);
    }
  }
});

test('an arrow follows the pointer, and someone else sees the same curve', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'editor']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);
  await ana.page.keyboard.press('a');
  await ana.drag({ x: 400, y: 400 }, { x: 700, y: 400 });
  await ana.drag({ x: 550, y: 400 }, { x: 640, y: 280 });
  await expectSameBoard(ana, bruno, 1);
  const [arrow] = (await bruno.elements()) as { start: Point; points: Point[] }[];
  if (!arrow) throw new Error('No arrow');
  const [point] = arrow.points;
  expect({ x: (point?.x ?? 0) - arrow.start.x, y: (point?.y ?? 0) - arrow.start.y }).toEqual({
    x: 240,
    y: -120,
  });
});
