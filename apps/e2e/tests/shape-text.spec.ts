import { readFile } from 'node:fs/promises';
import { expect, expectSameBoard, type Person, test } from '../people.ts';

interface Saved {
  readonly type: string;
  readonly text?: string;
  readonly x: number;
  readonly y: number;
  readonly height: number;
}

const find = async (person: Person, type: string) =>
  ((await person.elements()) as Saved[]).find((element) => element.type === type);

/** Without its ends, which follow the shapes. */
async function findArrow(person: Person) {
  const { start, end, ...arrow } = (await find(person, 'arrow')) as Saved & Record<string, unknown>;
  return arrow;
}

/** The text of each line in the SVG, and the place where it is on the board. */
async function exportedTexts({ page }: Person) {
  const downloading = page.waitForEvent('download');
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search for a command' }).fill('Export as SVG');
  await page.getByRole('option', { name: 'Export as SVG' }).click();
  const svg = await readFile(await (await downloading).path(), 'utf8');
  return new Map(
    [...svg.matchAll(/<text x="([\d.-]+)" y="([\d.-]+)"[^>]*>([^<]*)<\/text>/g)].map(
      ([, x, y, text]) => [text, { x: Number(x), y: Number(y) }],
    ),
  );
}

test('two people see what one writes in a shape and on an arrow, also when the shape moves', async ({
  arrive,
}) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'editor']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);

  await ana.page.keyboard.press('r');
  await ana.drag({ x: 200, y: 200 }, { x: 360, y: 280 });
  // Drawing does not open the text.
  await expect(ana.page.getByRole('textbox', { name: 'Shape text' })).toHaveCount(0);
  await ana.page.keyboard.press('o');
  await ana.drag({ x: 640, y: 200 }, { x: 800, y: 280 });
  await ana.page.keyboard.press('a');
  await ana.drag({ x: 280, y: 240 }, { x: 720, y: 240 });
  await expectSameBoard(ana, bruno, 3);
  const before = await findArrow(ana);

  await ana.page.mouse.dblclick(280, 240);
  await ana.page.keyboard.type('Login');
  await ana.page.keyboard.press('Escape');
  await ana.page.mouse.dblclick(500, 240);
  const field = ana.page.getByRole('textbox', { name: 'Arrow text' });
  await expect(field).toBeFocused();
  await ana.page.keyboard.type('yes');
  const place = await field.boundingBox();

  // Bruno moves the shape while Ana still writes on the arrow.
  await expect(
    bruno.page.getByRole('option', { name: 'Rectangle “Login”', exact: true }),
  ).toBeAttached();
  await bruno.drag({ x: 280, y: 215 }, { x: 280, y: 415 });
  await expect
    .poll(async () => (await field.boundingBox())?.y)
    .toBeGreaterThan((place?.y ?? 0) + 60);
  await expect(field).toBeFocused();
  await ana.page.keyboard.press('Escape');

  await expect(
    bruno.page.getByRole('option', { name: /^Arrow “yes” from rectangle/ }),
  ).toBeAttached();
  await expectSameBoard(ana, bruno, 3);
  expect(await findArrow(bruno)).toEqual({ ...before, text: 'yes' });
  const box = await find(bruno, 'rectangle');
  expect(box).toMatchObject({ text: 'Login', height: 80 });

  const [forAna, forBruno] = [await exportedTexts(ana), await exportedTexts(bruno)];
  expect(forAna.get('yes')).toBeDefined();
  expect(forBruno).toEqual(forAna);

  // Each undoes only what is theirs.
  await ana.page.keyboard.press('Control+z');
  await expectSameBoard(ana, bruno, 3);
  expect(await findArrow(bruno)).toEqual(before);
  expect(await find(bruno, 'rectangle')).toEqual(box);

  // A text that does not fit makes the shape grow down from its corner.
  await ana.page.mouse.dblclick(280, 440);
  await ana.page.keyboard.type(' with a name that needs more than two lines');
  await ana.page.keyboard.press('Escape');
  await expectSameBoard(ana, bruno, 3);
  const taller = await find(bruno, 'rectangle');
  expect(taller?.height).toBeGreaterThan(80);
  expect(taller?.y).toBe(box?.y);
});
