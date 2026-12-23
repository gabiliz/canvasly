import { expect, expectSameBoard, type Person, test } from '../people.ts';

async function signUp({ page, name, email }: Person) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Create an account' }).click();
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('a long password');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Your boards' })).toBeVisible();
}

test('two people on two instances share a board and draw on it together', async ({ arrive }) => {
  const ana = await arrive('Ana', 0);
  const bruno = await arrive('Bruno', 1);
  await Promise.all([signUp(ana), signUp(bruno)]);

  await ana.page.getByRole('button', { name: 'New board' }).click();
  await ana.page.getByLabel('Title').fill('Roadmap');
  await ana.page.getByRole('button', { name: 'Create' }).click();
  await ana.expectStatus('Connected');
  await ana.page.getByRole('button', { name: 'Share' }).click();
  await ana.page.getByLabel('Email').fill(bruno.email);
  await ana.page.getByRole('button', { name: 'Add' }).click();
  await expect(ana.page.getByText('Bruno is now an editor.')).toBeVisible();
  await ana.page.getByRole('button', { name: 'Done' }).click();

  await bruno.page.reload();
  await bruno.page.getByRole('link', { name: 'Roadmap' }).click();
  await bruno.expectStatus('Connected');
  await Promise.all(
    [ana, bruno].map(({ page }) =>
      expect(page.getByRole('button', { name: '2 people here' })).toBeVisible(),
    ),
  );

  // At the same time, on their own and then on the same element.
  await ana.draw({ x: 300, y: 300 });
  await Promise.all([ana.draw({ x: 600, y: 300 }), bruno.draw({ x: 900, y: 300 })]);
  await expectSameBoard(ana, bruno, 3);
  const before = await ana.elements();
  await Promise.all([
    ana.drag({ x: 330, y: 330 }, { x: 330, y: 500 }),
    bruno.drag({ x: 330, y: 330 }, { x: 500, y: 500 }),
  ]);
  await expectSameBoard(ana, bruno, 3);
  expect(await ana.elements()).not.toEqual(before);

  await bruno.page.mouse.move(700, 600);
  const cursor = ana.page.getByText('Bruno', { exact: true });
  // Both opened an empty board and look at the same place, so it is where Bruno points, plus the space for the arrow.
  await expect
    .poll(async () => {
      const box = await cursor.boundingBox();
      return box && Math.hypot(box.x - 700, box.y - 600);
    })
    .toBeLessThan(30);

  await ana.page.getByRole('button', { name: '2 people here' }).click();
  await ana.page.getByRole('button', { name: 'Follow Bruno' }).click();
  await expect(ana.page.getByText('Following Bruno', { exact: true })).toBeVisible();
  await bruno.page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(ana.page.getByText('125%')).toBeVisible();

  await bruno.page.getByRole('link', { name: 'Back to your boards' }).click();
  await expect(ana.page.getByRole('button', { name: '1 person here' })).toBeVisible();
  await expect(cursor).toHaveCount(0);
});
