import { expect, expectSameBoard, type Person, test } from '../people.ts';
import { kill, pause, start, stop, unpause } from '../stack.ts';

type Arrive = (name: string, instance: 0 | 1) => Promise<Person>;

/** Ana on one instance and Bruno on the other, with one element on the board. */
async function openTogether(arrive: Arrive) {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'editor']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);
  await ana.draw({ x: 300, y: 300 });
  await bruno.expectElements(1);
  return { ana, bruno, boardId };
}

/** What the database has: everyone leaves and the instances forget what is in memory. */
async function expectStored(people: Person[], boardId: string, count: number) {
  const [first] = people;
  if (!first) throw new Error('Nobody to look');
  await Promise.all(people.map(({ page }) => page.goto('about:blank')));
  await stop('api-1', 'api-2');
  await start('api-1', 'api-2');
  await first.open(boardId);
  await first.expectElements(count);
}

test('edits made offline arrive after reconnecting', async ({ arrive }) => {
  const { ana, bruno } = await openTogether(arrive);
  await bruno.context.setOffline(true);
  await bruno.expectStatus('Offline');
  await bruno.draw({ x: 600, y: 300 });
  await expect(bruno.page.getByText(/^Changes are saved on this device/)).toBeVisible();
  // The same element on both sides, without seeing each other.
  await bruno.drag({ x: 330, y: 330 }, { x: 330, y: 500 });
  await ana.drag({ x: 330, y: 330 }, { x: 500, y: 500 });
  await ana.draw({ x: 900, y: 300 });
  await ana.expectElements(2);
  await bruno.expectElements(2);

  await bruno.context.setOffline(false);
  await bruno.expectStatus('Connected');
  await expectSameBoard(ana, bruno, 3);
});

test('a normal stop stores what is pending before it ends', async ({ arrive }) => {
  const { ana, bruno, boardId } = await openTogether(arrive);
  // Postgres answers nothing, so what comes next is only in the memory of the instances.
  await pause('postgres');
  try {
    await ana.draw({ x: 600, y: 300 });
    await bruno.expectElements(2);
    const stopped = stop('api-1', 'api-2');
    // The clients are disconnected first. They must not come back later and send it again.
    await Promise.all([ana.expectStatus('Reconnecting…'), bruno.expectStatus('Reconnecting…')]);
    await Promise.all([ana, bruno].map(({ page }) => page.goto('about:blank')));
    await unpause('postgres');
    await stopped;
  } finally {
    await unpause('postgres').catch(() => {});
    await start('api-1', 'api-2');
  }
  await expectStored([ana], boardId, 2);
});

test('after a kill, the open boards send again what was not stored', async ({ arrive }) => {
  const { ana, bruno, boardId } = await openTogether(arrive);
  await pause('postgres');
  try {
    await ana.draw({ x: 600, y: 300 });
    await bruno.expectElements(2);
    await kill('api-1', 'api-2');
    await Promise.all([ana.expectStatus('Reconnecting…'), bruno.expectStatus('Reconnecting…')]);
    await ana.draw({ x: 900, y: 300 });
  } finally {
    await unpause('postgres');
    await start('api-1', 'api-2');
  }
  await Promise.all([ana.expectStatus('Connected'), bruno.expectStatus('Connected')]);
  await expectSameBoard(ana, bruno, 3);
  await expectStored([ana, bruno], boardId, 3);
});

test('without Redis each instance goes on, and they converge when it is back', async ({
  arrive,
}) => {
  const { ana, bruno } = await openTogether(arrive);
  await stop('redis');
  try {
    await ana.draw({ x: 600, y: 300 });
    await bruno.draw({ x: 900, y: 300 });
    await bruno.page.keyboard.press('Control+a');
    await bruno.page.keyboard.press('Control+d');
    await ana.expectElements(2);
    await bruno.expectElements(4);
  } finally {
    await start('redis');
  }
  await expectSameBoard(ana, bruno, 5);
  await Promise.all([ana.expectStatus('Connected'), bruno.expectStatus('Connected')]);
});

test('edits made while Postgres is stopped are stored when it is back', async ({ arrive }) => {
  const { ana, bruno, boardId } = await openTogether(arrive);
  await stop('postgres');
  try {
    await Promise.all([ana.draw({ x: 600, y: 300 }), bruno.draw({ x: 900, y: 300 })]);
    await expectSameBoard(ana, bruno, 3);
  } finally {
    await start('postgres');
  }
  await expectStored([ana, bruno], boardId, 3);
});

test('says that an edit is too big instead of trying forever', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  await ana.open(await ana.createBoard());
  await ana.page.evaluate(() => {
    // Many elements are sent in parts, but nothing divides the points of one stroke.
    const points = Array.from({ length: 300_000 }, (_, index) => ({
      x: (index % 1_000) / 999,
      y: index / 300_001,
    }));
    const elements = [
      {
        id: 'stroke',
        type: 'freehand',
        x: 0,
        y: 0,
        width: 400,
        height: 300,
        rotation: 0,
        z: 1,
        stroke: '#112233',
        points,
      },
    ];
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', JSON.stringify({ type: 'canvasly/elements', elements }));
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }));
  });
  await expect(ana.page.getByText(/^Your last changes are too big to send/)).toBeVisible();
  await ana.expectElements(1);

  // They are on disk, so without a way to give them up nobody could use this board here again.
  await ana.page.reload();
  await expect(ana.page.getByText(/^Your last changes are too big to send/)).toBeVisible();
  await ana.expectElements(1);
  await ana.page.getByRole('button', { name: 'Discard my last changes' }).click();
  await ana.expectStatus('Connected');
  await ana.expectElements(0);
});
