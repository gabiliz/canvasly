import { expect, type Person, test } from '../people.ts';

interface Copied {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly groupId?: string | null;
  readonly locked?: boolean;
}

/** What is selected, as "copy" gives it. `elements` of a person selects all, which skips locks. */
const selected = ({ page }: Person): Promise<Copied[]> =>
  page.evaluate(() => {
    const clipboardData = new DataTransfer();
    document.body.dispatchEvent(new ClipboardEvent('copy', { clipboardData, bubbles: true }));
    const copied = clipboardData.getData('text/plain');
    const { elements } = JSON.parse(copied || '{"elements":[]}') as { elements: Copied[] };
    // Each person selected them in an order of their own.
    return elements.sort((a, b) => a.z - b.z);
  });

const announced = ({ page }: Person, text: string) =>
  expect(page.locator('p[role="status"]', { hasText: text })).toBeAttached();

async function runCommand({ page }: Person, name: string): Promise<void> {
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill(name);
  await page.getByRole('option', { name }).first().click();
}

test('two people group, move and align the same elements', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'editor']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);
  await ana.draw({ x: 300, y: 300 });
  await ana.draw({ x: 550, y: 340 });
  await ana.draw({ x: 800, y: 420 });
  await bruno.expectElements(3);

  await ana.drag({ x: 200, y: 200 }, { x: 680, y: 440 });
  await ana.page.keyboard.press('Control+g');
  await announced(ana, 'Grouped 2 elements');
  // One click selects both for the other person too, and a drag moves both.
  await expect(async () => {
    await bruno.page.keyboard.press('Escape');
    await bruno.page.mouse.click(300, 300);
    expect(await selected(bruno)).toHaveLength(2);
  }).toPass();
  const before = await selected(bruno);
  await bruno.page.keyboard.down('Control');
  await bruno.drag({ x: 300, y: 300 }, { x: 300, y: 350 });
  await bruno.page.keyboard.up('Control');
  const after = await selected(bruno);
  expect(after.map(({ y }) => y)).toEqual(before.map(({ y }) => y + 50));
  await expect.poll(() => selected(ana)).toEqual(after);

  await ana.page.keyboard.press('Control+a');
  await runCommand(ana, 'Align top');
  await announced(ana, 'Aligned top');
  const tops = async (person: Person) => (await selected(person)).map(({ y }) => y);
  // The group keeps its shape, and its top is where the third element's was or the other way around.
  const [first = 0, second = 0, third = 0] = await tops(ana);
  expect(second - first).toBe(40);
  expect(third).toBe(first);
  await bruno.page.keyboard.press('Control+a');
  await expect.poll(() => tops(bruno)).toEqual([first, second, third]);
});

test('a lock reaches the other person, and the keyboard alone takes it off', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const eva = await (await arrive('Eva', 0)).register();
  const boardId = await ana.createBoard([bruno, 'editor'], [eva, 'viewer']);
  await Promise.all([ana.open(boardId), bruno.open(boardId), eva.open(boardId)]);
  await ana.draw({ x: 400, y: 300 });
  await bruno.expectElements(1);
  await eva.expectElements(1);
  await ana.page.keyboard.press('Control+Shift+l');
  await announced(ana, 'Locked');

  const list = bruno.page.getByRole('listbox');
  await list.focus();
  await expect(bruno.page.getByRole('option')).toHaveText('Rectangle, locked');
  await bruno.page.mouse.click(400, 300);
  const [locked] = await selected(bruno);
  expect(locked).toMatchObject({ locked: true });
  await bruno.drag({ x: 400, y: 300 }, { x: 500, y: 400 });
  await bruno.page.keyboard.press('Delete');
  expect(await selected(bruno)).toEqual([locked]);

  // A viewer has none of the commands, and the keys do nothing.
  await eva.page.mouse.click(400, 300);
  await eva.page.keyboard.press('Control+Shift+l');
  await eva.page.keyboard.press('Control+k');
  await eva.page.getByRole('combobox').fill('lock');
  await expect(eva.page.getByText('No commands found')).toBeVisible();
  await eva.page.keyboard.press('Escape');
  expect(await selected(eva)).toEqual([locked]);

  await list.focus();
  await bruno.page.keyboard.press('Home');
  await bruno.page.keyboard.press('Control+Shift+l');
  await announced(bruno, 'Unlocked');
  await bruno.page.keyboard.press('Alt+ArrowRight');
  await expect.poll(async () => (await selected(ana))[0]?.x).toBe((locked?.x ?? 0) + 5);
});
