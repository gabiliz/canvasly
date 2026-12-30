import { readFile } from 'node:fs/promises';
import { expect, expectSameBoard, type Person, type Point, test } from '../people.ts';

interface Saved {
  readonly id: string;
  readonly type: string;
  readonly x: number;
  readonly y: number;
  readonly frameId?: string | null;
}

/** The frame, and the boxes from left to right. */
async function find(person: Person) {
  const all = (await person.elements()) as Saved[];
  const frame = all.find(({ type }) => type === 'frame') as Saved;
  const boxes = all.filter(({ type }) => type === 'rectangle').sort((a, b) => a.x - b.x);
  return { all, frame, boxes };
}

async function exportSvg({ page }: Person): Promise<string> {
  const downloading = page.waitForEvent('download');
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search for a command' }).fill('Export as SVG');
  await page.getByRole('option', { name: 'Export as SVG' }).click();
  return await readFile(await (await downloading).path(), 'utf8');
}

/** Without snapping, which would add a little to some of the distances. */
async function hold({ page }: Person, from: Point, to: Point) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.keyboard.down('Control');
  await page.mouse.move(to.x, to.y, { steps: 10 });
}
async function drop({ page }: Person) {
  await page.mouse.up();
  await page.keyboard.up('Control');
}

/** Two boxes, one more that is far from them, and a frame around the two. */
async function meet(arrive: (name: string, instance: 0 | 1) => Promise<Person>) {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'editor']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);
  for (const x of [400, 600, 1000]) {
    await ana.page.keyboard.press('r');
    await ana.drag({ x, y: 300 }, { x: x + 80, y: 360 });
  }
  await ana.page.keyboard.press('f');
  await ana.drag({ x: 340, y: 220 }, { x: 740, y: 480 });
  await expectSameBoard(ana, bruno, 4);
  return { ana, bruno };
}

test('one moves the frame while the other moves something in it, and nothing is lost', async ({
  arrive,
}) => {
  const { ana, bruno } = await meet(arrive);
  const before = await find(ana);
  const { id } = before.frame;
  expect(before.boxes.map(({ frameId }) => frameId)).toEqual([id, id, undefined]);

  // Ana holds the frame by its border when Bruno drops the first box lower, still in the frame.
  await hold(ana, { x: 540, y: 480 }, { x: 540, y: 530 });
  await hold(bruno, { x: 440, y: 330 }, { x: 440, y: 400 });
  await drop(bruno);
  await bruno.expectSent();
  await drop(ana);
  await expectSameBoard(ana, bruno, 4);
  const after = await find(bruno);
  const moved = after.boxes.map(({ y }, index) => y - (before.boxes[index]?.y ?? 0));
  expect(after.frame.y - before.frame.y).toBeCloseTo(50);
  // Bruno's 70 and Ana's 50.
  expect(moved.map(Math.round)).toEqual([120, 50, 0]);

  // Now the frame is dropped while Bruno holds the second box, which stays under the pointer.
  await hold(bruno, { x: 640, y: 380 }, { x: 640, y: 390 });
  await hold(ana, { x: 540, y: 530 }, { x: 540, y: 560 });
  await drop(ana);
  await ana.expectSent();
  await bruno.page.mouse.move(640, 400);
  await drop(bruno);
  await expectSameBoard(ana, bruno, 4);
  const last = await find(ana);
  expect(Math.round((last.boxes[1]?.y ?? 0) - (after.boxes[1]?.y ?? 0))).toBe(20);
  expect(last.boxes.map(({ frameId }) => frameId)).toEqual([id, id, undefined]);

  // Each one undoes what they did, and the board is still the same for both.
  await ana.page.keyboard.press('Control+z');
  await bruno.page.keyboard.press('Control+z');
  await expectSameBoard(ana, bruno, 4);

  // Without the frame, what was in it stays.
  await ana.page.mouse.click(345, (await topOfFrame(ana)) - 10);
  await ana.page.keyboard.press('Delete');
  await expectSameBoard(ana, bruno, 3);
  await ana.page.keyboard.press('Control+z');
  await expectSameBoard(ana, bruno, 4);
  expect((await find(bruno)).boxes.map(({ frameId }) => frameId)).toEqual([id, id, undefined]);
});

/** On screen. The camera did not move, so it is as far from there as it is on the board. */
async function topOfFrame(person: Person): Promise<number> {
  const { boxes, frame } = await find(person);
  // The last box never moves.
  return 300 + frame.y - (boxes[2]?.y ?? 0);
}

test('a frame is renamed, exported alone and copied with what is in it', async ({ arrive }) => {
  const { ana, bruno } = await meet(arrive);
  await ana.page.mouse.dblclick(360, 210);
  const field = ana.page.getByRole('textbox', { name: 'Frame name' });
  await field.fill('Login');
  await ana.page.keyboard.press('Enter');
  await expect(field).toHaveCount(0);
  await expect(
    bruno.page.getByRole('option', { name: 'Frame “Login”, 2 elements' }),
  ).toBeAttached();

  const svg = await exportSvg(ana);
  expect(svg).toContain('>Login</text>');
  // The background is not a path. Two boxes and the border are.
  expect(svg.match(/<path /g)).toHaveLength(3);

  await ana.page.keyboard.press('Control+d');
  await expectSameBoard(ana, bruno, 7);
  const { all } = await find(bruno);
  const frames = all.filter(({ type }) => type === 'frame').map(({ id }) => id);
  expect(frames).toHaveLength(2);
  for (const id of frames) expect(all.filter(({ frameId }) => frameId === id)).toHaveLength(2);
  await ana.page.keyboard.press('Control+z');
  await expectSameBoard(ana, bruno, 4);
});
