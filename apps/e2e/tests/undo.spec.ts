import { expect, expectSameBoard, type Person, test } from '../people.ts';

// Two people change the same element without seeing it, and then undo. See ADR 0016.

const goOffline = async (person: Person) => {
  await person.context.setOffline(true);
  await person.expectStatus('Offline');
};

const comeBack = async (person: Person) => {
  await person.context.setOffline(false);
  await person.expectStatus('Connected');
  await person.expectSent();
};

const positions = async (person: Person) =>
  ((await person.elements()) as { x: number }[]).map(({ x }) => x);

/**
 * Ana and Bruno, on two instances, with a rectangle at (400, 350). Someone else drew it, because undo
 * skips a step that no longer changes anything, and would go on to the drawing itself.
 */
async function meet(arrive: (name: string, instance: 0 | 1) => Promise<Person>) {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const carla = await (await arrive('Carla', 0)).register();
  const boardId = await ana.createBoard([bruno, 'editor'], [carla, 'editor']);
  await Promise.all([ana, bruno, carla].map((person) => person.open(boardId)));
  await carla.draw({ x: 400, y: 350 });
  await expectSameBoard(ana, bruno, 1);
  const [start = 0] = await positions(ana);
  return { ana, bruno, start, before: await ana.elements() };
}

test('an element that two people moved stays when both undo it', async ({ arrive }) => {
  const { ana, bruno, start, before } = await meet(arrive);
  await goOffline(bruno);
  await ana.drag({ x: 410, y: 360 }, { x: 510, y: 460 });
  await bruno.drag({ x: 410, y: 360 }, { x: 310, y: 260 });
  expect(await positions(ana)).toEqual([start + 100]);
  expect(await positions(bruno)).toEqual([start - 100]);
  await comeBack(bruno);
  await expectSameBoard(ana, bruno, 1);

  // One of the two moves counts, and Yjs decides which. Undoing that one is what lost the element.
  const [now = 0] = await positions(ana);
  for (const person of now > start ? [ana, bruno] : [bruno, ana]) {
    await person.page.keyboard.press('Control+z');
    await person.expectSent();
    await expectSameBoard(ana, bruno, 1);
  }
  expect(await ana.elements()).toEqual(before);

  await ana.page.reload();
  await ana.expectStatus('Connected');
  await expectSameBoard(ana, bruno, 1);
});

test('an element that comes back from a deletion is whole, also when someone moved it', async ({
  arrive,
}) => {
  const { ana, bruno, start, before } = await meet(arrive);
  // The move has to reach the server first. After the deletion, the server drops it.
  await goOffline(ana);
  await ana.page.keyboard.press('Control+a');
  await ana.page.keyboard.press('Delete');
  await ana.expectElements(0);
  await bruno.drag({ x: 410, y: 360 }, { x: 310, y: 260 });
  expect(await positions(bruno)).toEqual([start - 100]);
  await bruno.expectSent();
  await comeBack(ana);
  await expectSameBoard(ana, bruno, 0);

  await ana.page.keyboard.press('Control+z');
  await expectSameBoard(ana, bruno, 1);
  expect(await bruno.elements()).toEqual(before);
});
