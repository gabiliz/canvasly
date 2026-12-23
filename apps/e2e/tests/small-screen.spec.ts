import { expect, test } from '../people.ts';

test('every control of a board can be reached on a small screen', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  await ana.page.setViewportSize({ width: 360, height: 640 });
  await ana.open(await ana.createBoard());
  const buttons = await ana.page.getByRole('button').all();
  expect(buttons.length).toBeGreaterThan(15);
  for (const button of buttons) {
    await expect(button).toBeInViewport({ ratio: 1 });
    const isOnTop = await button.evaluate((node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    });
    expect(isOnTop, `${await button.getAttribute('aria-label')} is not covered`).toBe(true);
  }
});
