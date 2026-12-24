import { readFile } from 'node:fs/promises';
import { expect, type Person, test } from '../people.ts';

/** Runs the command from the palette, as a person would, and reads the file that is downloaded. */
async function exportAs({ page }: Person, format: 'PNG' | 'SVG') {
  const downloading = page.waitForEvent('download');
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search for a command' }).fill(`Export as ${format}`);
  await page.getByRole('option', { name: `Export as ${format}` }).click();
  const download = await downloading;
  return { name: download.suggestedFilename(), content: await readFile(await download.path()) };
}

test('a viewer downloads the board as PNG and SVG, and both open', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'viewer']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);
  await ana.draw({ x: 300, y: 300 });
  await ana.page.keyboard.press('s');
  await ana.page.mouse.click(600, 300);
  await ana.page.keyboard.type('<b>Ship & rest</b>');
  await ana.page.keyboard.press('Escape');
  await bruno.expectElements(2);

  const png = await exportAs(bruno, 'PNG');
  const svg = await exportAs(bruno, 'SVG');
  expect(png.name).toBe('Plans – Canvasly.png');
  expect(svg.name).toBe('Plans – Canvasly.svg');

  const sizes = await bruno.page.evaluate(
    (urls) =>
      Promise.all(
        urls.map(async (url) => {
          const image = new Image();
          image.src = url;
          await image.decode();
          return { width: image.naturalWidth, height: image.naturalHeight };
        }),
      ),
    [
      `data:image/png;base64,${png.content.toString('base64')}`,
      `data:image/svg+xml;base64,${svg.content.toString('base64')}`,
    ],
  );
  const [pngSize, svgSize] = sizes;
  if (!pngSize || !svgSize) throw new Error('No images');
  // Both are in view, so neither can be larger than the screen.
  expect(svgSize.width).toBeGreaterThan(300);
  expect(Math.abs(pngSize.width - 2 * svgSize.width)).toBeLessThanOrEqual(2);
  expect(Math.abs(pngSize.height - 2 * svgSize.height)).toBeLessThanOrEqual(2);
  expect(svg.content.toString()).toContain('>&lt;b&gt;Ship &amp;</text>');
});
