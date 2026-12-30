import { expect, type Person, test } from '../people.ts';

async function note({ page }: Person, x: number, text: string) {
  await page.keyboard.press('s');
  await page.mouse.click(x, 300);
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
}

const bar = ({ page }: Person) => page.locator('search');
const field = ({ page }: Person) => page.getByRole('textbox', { name: 'Find text' });

test('a viewer finds text, and follows what others change', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'viewer']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);
  await note(ana, 300, 'Ação one');
  await note(ana, 600, 'Ação two');
  await bruno.expectElements(2);

  await bruno.page.keyboard.press('Control+f');
  await expect(field(bruno)).toBeFocused();
  await field(bruno).fill('acao');
  await expect(bar(bruno).getByRole('status')).toHaveText(/^1 of 2: Sticky note “Ação one”/);
  await bruno.page.keyboard.press('Enter');
  await expect(bar(bruno).getByRole('status')).toHaveText(/^2 of 2/);
  await bruno.page.keyboard.press('Shift+Enter');
  await expect(bar(bruno).getByRole('status')).toHaveText(/^1 of 2/);
  await expect(field(bruno)).toBeFocused();

  await note(ana, 900, 'Ação three');
  await expect(bar(bruno).getByRole('status')).toHaveText(/^1 of 3/);

  await bruno.page.keyboard.press('Escape');
  await expect(bar(bruno)).toHaveCount(0);
});

test('the command palette opens the search, and closing it gives the focus back', async ({
  arrive,
}) => {
  const ana = await (await arrive('Ana', 0)).register();
  await ana.open(await ana.createBoard());
  await note(ana, 400, 'Plan');
  const list = ana.page.getByRole('listbox', { name: 'Board elements' });
  await list.focus();

  await ana.page.keyboard.press('Control+k');
  await ana.page.getByRole('combobox', { name: 'Search for a command' }).fill('Find text');
  await expect(ana.page.getByRole('option', { name: /^Find text/ })).toBeVisible();
  await ana.page.keyboard.press('ArrowDown');
  await ana.page.keyboard.press('Enter');
  await expect(field(ana)).toBeFocused();
  await ana.page.keyboard.type('plan');
  await expect(bar(ana).getByRole('status')).toHaveText(/^1 of 1/);
  await ana.page.getByRole('button', { name: 'Close search' }).click();
  await expect(list).toBeFocused();
});
