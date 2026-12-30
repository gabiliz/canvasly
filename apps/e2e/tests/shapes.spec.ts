import { readFile } from 'node:fs/promises';
import { expect, expectSameBoard, type Person, test } from '../people.ts';

const choose = ({ page }: Person, group: string, option: string) =>
  page
    .getByRole('region', { name: 'Style' })
    .getByRole('group', { name: group, exact: true })
    .getByRole('button', { name: option, exact: true })
    .click();

test('two people see the same shapes, heads, sizes and see-through elements', async ({
  arrive,
}) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'editor']);
  const errors: string[] = [];
  for (const { page } of [ana, bruno]) {
    page.on('pageerror', ({ message }) => errors.push(message));
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  }
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);

  await ana.page.keyboard.press('d');
  await ana.drag({ x: 200, y: 250 }, { x: 400, y: 400 });
  await choose(ana, 'Opacity', '50%');
  await bruno.expectElements(1);

  await bruno.page.keyboard.press('l');
  await bruno.drag({ x: 500, y: 300 }, { x: 800, y: 300 });
  await choose(bruno, 'End of the line', 'Triangle');
  await choose(bruno, 'Start of the line', 'Dot');

  await ana.expectElements(2);
  await ana.page.keyboard.press('s');
  await ana.page.mouse.click(400, 550);
  await ana.page.keyboard.type('Big words');
  await ana.page.keyboard.press('Escape');
  await choose(ana, 'Text size', 'Extra large');

  await expectSameBoard(ana, bruno, 3);
  const elements = await bruno.elements();
  for (const expected of [
    { type: 'rectangle', shape: 'diamond', opacity: 0.5 },
    { type: 'arrow', startHead: 'dot', endHead: 'triangle' },
    { type: 'sticky', text: 'Big words', fontSize: 36 },
  ])
    expect(elements).toContainEqual(expect.objectContaining(expected));

  // A corner of the box is not part of the diamond, and its middle is.
  await bruno.page.mouse.click(215, 265);
  await expect(bruno.page.getByRole('region', { name: 'Style' })).toHaveCount(0);
  await bruno.page.mouse.click(300, 325);
  await expect(bruno.page.getByRole('region', { name: 'Style' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('where the parts of a see-through shape overlap, it is not darker', async ({ arrive }) => {
  const { page } = await arrive('Ana', 0);
  await page.goto('/demo');
  // Before this, a shortcut would do nothing.
  await expect(page.getByText('0 elements on the board')).toBeAttached();
  // The demo has a grid, and one of its dots is where this reads the color of the board.
  await page.keyboard.press('g');
  /** The color in the middle of a thick line, over the edge of the fill. */
  const colorAt = async (x: number, y: number) => {
    const shot = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
    return page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const context = new OffscreenCanvas(1, 1).getContext('2d');
      context?.drawImage(image, 0, 0);
      return [...(context?.getImageData(0, 0, 1, 1).data ?? [])].slice(0, 3);
    }, shot.toString('base64'));
  };
  const ana = { page } as Person;
  await page.keyboard.press('r');
  await choose(ana, 'Thickness', 'Thick');
  await choose(ana, 'Line', 'Black');
  await page.mouse.move(300, 300);
  await page.mouse.down();
  await page.mouse.move(500, 450, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press('Escape');
  await page.mouse.move(700, 600);
  const board = await colorAt(700, 200);
  // The line is 8 wide, and only its inner half has the fill behind.
  const [outer, inner] = [297, 303];
  await expect.poll(() => colorAt(inner, 375)).toEqual([31, 41, 55]);
  await page.mouse.click(400, 375);
  await choose(ana, 'Opacity', '50%');
  await page.keyboard.press('Escape');
  await page.mouse.move(700, 600);
  const blended = [31, 41, 55].map((value, index) => (value + (board[index] ?? 0)) / 2);
  for (const x of [outer, inner])
    await expect
      .poll(async () =>
        Math.max(
          ...(await colorAt(x, 375)).map((value, index) => Math.abs(value - (blended[index] ?? 0))),
        ),
      )
      .toBeLessThan(3);

  const download = page.waitForEvent('download');
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('SVG');
  await page.getByRole('option', { name: 'Export as SVG' }).click();
  const svg = await readFile(await (await download).path(), 'utf8');
  expect(svg).toContain('<g opacity="0.5">');
});
