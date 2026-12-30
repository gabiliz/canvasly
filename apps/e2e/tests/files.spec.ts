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
