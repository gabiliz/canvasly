import { readFile } from 'node:fs/promises';
import { expect, expectSameBoard, type Person, test } from '../people.ts';

/** Runs a command from the palette, as a person would. */
async function run({ page }: Person, command: string) {
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search for a command' }).fill(command);
  await page.getByRole('option', { name: command }).click();
}

async function save(person: Person) {
  const downloading = person.page.waitForEvent('download');
  await run(person, 'Save as a file');
  const download = await downloading;
  return { name: download.suggestedFilename(), buffer: await readFile(await download.path()) };
}

async function openFile(person: Person, file: { name: string; buffer: Buffer }) {
  const choosing = person.page.waitForEvent('filechooser');
  await run(person, 'Open a file');
  await (await choosing).setFiles({ ...file, mimeType: 'application/json' });
}

test('what a viewer saves, an editor opens on another board, and everyone sees it', async ({
  arrive,
}) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const source = await ana.createBoard([bruno, 'viewer']);
  await Promise.all([ana.open(source), bruno.open(source)]);
  await ana.draw({ x: 300, y: 300 });
  await ana.draw({ x: 600, y: 300 });
  await bruno.expectElements(2);
  const file = await save(bruno);
  expect(file.name).toBe('Plans – Canvasly.canvasly');

  const target = await ana.createBoard([bruno, 'editor']);
  await Promise.all([ana.open(target), bruno.open(target)]);
  await openFile(ana, file);
  await expectSameBoard(ana, bruno, 2);
  // The same file again, which adds to what is there.
  await openFile(ana, file);
  await expectSameBoard(ana, bruno, 4);
  await ana.page.keyboard.press('Control+z');
  await expectSameBoard(ana, bruno, 2);

  await openFile(ana, { name: 'no.canvasly', buffer: Buffer.from('not a board') });
  await expect(ana.page.getByRole('alert')).toContainText('It is not a Canvasly file.');
});

/** Notes with the most text. 300 of them are about 3 MB, and the server takes 5 MB in one message. */
const largeFile = () => {
  const elements = Array.from({ length: 300 }, (_, index) => ({
    id: `${index}`,
    type: 'sticky',
    z: index,
    x: (index % 20) * 220,
    y: Math.floor(index / 20) * 220,
    width: 200,
    height: 200,
    rotation: 0,
    fill: '#ffee88',
    text: 'abc '.repeat(2_500),
  }));
  const content = JSON.stringify({ type: 'canvasly/board', version: 1, elements });
  return { name: 'large.canvasly', buffer: Buffer.from(content) };
};

test('two large files opened without a connection reach everyone, also after they were refused', async ({
  arrive,
}) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'editor']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);
  const openBoth = async () => {
    await ana.context.setOffline(true);
    await ana.expectStatus('Offline');
    const before = (await ana.elements()).length;
    await openFile(ana, largeFile());
    await ana.expectElements(before + 300);
    await openFile(ana, largeFile());
    await ana.expectElements(before + 600);
  };
  await openBoth();
  await ana.context.setOffline(false);
  await expectSameBoard(ana, bruno, 600);
  await ana.expectSent();

  // What someone has who was refused by a version that sent it all in one message.
  await openBoth();
  await ana.page.routeWebSocket(/\/ws\/boards\//, (socket) => socket.close({ code: 1009 }));
  await ana.context.setOffline(false);
  await expect(ana.page.getByRole('alert')).toContainText('too big to send');
  const next = await ana.context.newPage();
  await ana.page.close();
  await next.goto(`/boards/${boardId}`);
  await bruno.expectElements(1_200);
  await expect(next.getByText('Connected', { exact: true }).first()).toBeVisible();
  await next.keyboard.press('r');
  await next.mouse.click(600, 400);
  await bruno.expectElements(1_201);
  await expect(next.getByRole('alert')).toHaveCount(0);
});
