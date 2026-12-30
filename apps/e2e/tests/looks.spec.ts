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
  await ana.page.getByRole('button', { name: 'Sketch' }).click();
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
  const ana = await arrive('Ana', 0);
  await ana.page.goto('/demo');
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
