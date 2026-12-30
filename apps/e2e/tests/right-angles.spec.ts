import { readFile } from 'node:fs/promises';
import { expect, expectSameBoard, type Person, type Point, test } from '../people.ts';

const findArrow = async (person: Person) =>
  ((await person.elements()) as { type: string }[]).find(({ type }) => type === 'arrow');

/** Where the arrow turns, from the only path without a fill and with a head that this board has. */
async function exportedPath({ page }: Person): Promise<Point[]> {
  const downloading = page.waitForEvent('download');
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search for a command' }).fill('Export as SVG');
  await page.getByRole('option', { name: 'Export as SVG' }).click();
  const svg = await readFile(await (await downloading).path(), 'utf8');
  const [line = ''] = [...svg.matchAll(/<path d="(M[^"Z]*)" fill="none"/g)]
    .map(([, data = '']) => data)
    .slice(-1);
  // The line comes first, and then the head.
  const [, first = ''] = line.split('M');
  return [...first.matchAll(/([\d.-]+) ([\d.-]+)/g)].map(([, x, y]) => ({
    x: Math.round(Number(x)),
    y: Math.round(Number(y)),
  }));
}

function expectRightAngles(path: readonly Point[]): void {
  path.slice(1).forEach((to, index) => {
    const from = path[index] as Point;
    expect(Number(to.x === from.x) + Number(to.y === from.y)).toBe(1);
  });
}

test('one draws an arrow with right angles, and both see the same path when the other moves a shape', async ({
  arrive,
}) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'editor']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);

  await ana.page.keyboard.press('r');
  await ana.drag({ x: 300, y: 200 }, { x: 440, y: 300 });
  await ana.page.keyboard.press('r');
  await ana.drag({ x: 700, y: 240 }, { x: 840, y: 340 });
  await ana.page.keyboard.press('a');
  const curve = ana.page
    .getByRole('region', { name: 'Style' })
    .getByRole('group', { name: 'Curve' });
  await curve.getByRole('button', { name: 'Right angles', exact: true }).click();
  await ana.drag({ x: 370, y: 250 }, { x: 770, y: 290 });
  await expectSameBoard(ana, bruno, 3);
  const drawn = await findArrow(ana);
  expect(drawn).toMatchObject({ route: 'elbow' });

  const before = await exportedPath(ana);
  expect(before).toHaveLength(4);
  expectRightAngles(before);
  expect(await exportedPath(bruno)).toEqual(before);

  // Bruno moves a shape far under the other one.
  await bruno.drag({ x: 720, y: 260 }, { x: 330, y: 560 });
  await expectSameBoard(ana, bruno, 3);
  const after = await exportedPath(bruno);
  expect(after).not.toEqual(before);
  expectRightAngles(after);
  await expect.poll(() => exportedPath(ana)).toEqual(after);

  // Only the shape was written: what is saved of the arrow is what Ana drew.
  await bruno.page.keyboard.press('Control+z');
  await expectSameBoard(ana, bruno, 3);
  await expect.poll(() => exportedPath(ana)).toEqual(before);
  expect(await exportedPath(bruno)).toEqual(before);
  expect(await findArrow(bruno)).toEqual(drawn);
  expect(await findArrow(bruno)).not.toHaveProperty('corners');
});
