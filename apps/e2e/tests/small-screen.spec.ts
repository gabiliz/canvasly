import { expect, test } from '../people.ts';

const LONG_TITLE = 'Everything we want to finish before the end of the quarter, and who does it';

test('every control of a board can be reached, whatever the size of the screen', async ({
  arrive,
}) => {
  const ana = await (await arrive('Ana', 0)).register();
  const boardId = await ana.createBoard();
  await ana.request('PATCH', `/boards/${boardId}`, { title: LONG_TITLE });
  await ana.page.setViewportSize({ width: 360, height: 640 });
  await ana.open(boardId);
  for (const width of [360, 768, 1024, 1130, 1280]) {
    await ana.page.setViewportSize({ width, height: width < 700 ? 640 : 720 });
    const buttons = await ana.page.getByRole('button').all();
    expect(buttons.length).toBeGreaterThan(15);
    for (const button of buttons) {
      const name = `${await button.getAttribute('aria-label')} at ${width}`;
      await expect.soft(button, name).toBeInViewport({ ratio: 1 });
      const isOnTop = await button.evaluate((node) => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      });
      expect.soft(isOnTop, `${name} is not covered`).toBe(true);
    }
  }
});
