import { ELEMENTS_MAP, MESSAGE_SYNC } from '@canvasly/shared';
import * as encoding from 'lib0/encoding';
import { writeUpdate } from 'y-protocols/sync';
import * as Y from 'yjs';
import { expect, type Person, test } from '../people.ts';

/** The message that adds a rectangle, as the app would send it. */
function drawMessage(): number[] {
  const doc = new Y.Doc();
  const rectangle = {
    id: 'raw',
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 50,
    height: 50,
    rotation: 0,
    z: 1,
    fill: '#ffffff',
    stroke: '#000000',
  };
  doc.getMap(ELEMENTS_MAP).set(rectangle.id, new Y.Map(Object.entries(rectangle)));
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_SYNC);
  writeUpdate(encoder, Y.encodeStateAsUpdate(doc));
  return [...encoding.toUint8Array(encoder)];
}

/** Sends a message over a WebSocket of their own, and waits until the server has read it. */
async function sendRaw({ page }: Person, boardId: string, message: number[]): Promise<void> {
  await page.evaluate(
    ({ url, bytes }) =>
      new Promise<void>((resolve, reject) => {
        const socket = new WebSocket(url);
        socket.binaryType = 'arraybuffer';
        socket.onopen = () => {
          socket.send(new Uint8Array(bytes));
          // Messages stay in order, so the answer to this question comes after reading the other.
          socket.send(new Uint8Array([0, 0, 1, 0]));
        };
        socket.onmessage = ({ data }) => {
          const [type, step] = new Uint8Array(data);
          if (type !== 0 || step !== 1) return;
          socket.close();
          resolve();
        };
        socket.onclose = ({ code }) => reject(new Error(`Closed with ${code}`));
      }),
    { url: `/ws/boards/${boardId}`, bytes: message },
  );
}

test('a viewer sees the changes and makes none, until the role changes', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'viewer']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);
  await ana.draw({ x: 300, y: 300 });
  await bruno.expectElements(1);

  await expect(bruno.page.getByText('View only')).toBeVisible();
  await expect(bruno.page.getByRole('group', { name: 'Tools' })).toHaveCount(0);
  await bruno.draw({ x: 600, y: 300 });
  await bruno.page.keyboard.press('Control+a');
  await bruno.page.keyboard.press('Delete');
  await bruno.expectElements(1);
  await sendRaw(bruno, boardId, drawMessage());
  // If the server had accepted it, both would have it before this one.
  await ana.draw({ x: 900, y: 300 });
  await bruno.expectElements(2);
  await ana.expectElements(2);

  await ana.page.getByRole('button', { name: 'Share' }).click();
  await ana.page.getByRole('combobox', { name: 'Role of Bruno' }).click();
  await ana.page.getByRole('option', { name: 'Editor' }).click();
  await ana.page.getByRole('button', { name: 'Done' }).click();
  await expect(bruno.page.getByRole('group', { name: 'Tools' })).toBeVisible();
  await bruno.expectStatus('Connected');
  await bruno.draw({ x: 600, y: 300 });
  await ana.expectElements(3);
  // The same message as before, so it was the role that stopped it.
  await sendRaw(bruno, boardId, drawMessage());
  await ana.expectElements(4);
});

test('a removed member loses the board, and keeps it when it is shared again at once', async ({
  arrive,
}) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'editor']);
  const { members } = await ana.request<{ members: { user: { id: string; name: string } }[] }>(
    'GET',
    `/boards/${boardId}/members`,
  );
  const brunoId = members.find(({ user }) => user.name === 'Bruno')?.user.id;
  const remove = () => ana.request('DELETE', `/boards/${boardId}/members/${brunoId}`);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);

  // Bruno's page asks for the board only after the connection was closed.
  const asked = Promise.withResolvers<void>();
  const shared = Promise.withResolvers<void>();
  await bruno.page.route(`**/api/boards/${boardId}`, async (route) => {
    asked.resolve();
    await shared.promise;
    await route.continue();
  });
  await remove();
  await asked.promise;
  await ana.request('POST', `/boards/${boardId}/share`, { email: bruno.email, role: 'editor' });
  shared.resolve();
  await bruno.expectStatus('Connected');
  await bruno.draw({ x: 300, y: 300 });
  await ana.expectElements(1);
  // Otherwise the board would stay open, to say that the edit may be lost.
  await bruno.expectSent();

  await remove();
  await expect(bruno.page.getByRole('heading', { name: 'Board not found' })).toBeVisible();
  await expect(ana.page.getByRole('button', { name: '1 person here' })).toBeVisible();
});

test('an expired access token is renewed, and signing out closes the board', async ({ arrive }) => {
  const ana = await (await arrive('Ana', 0)).register();
  const boardId = await ana.createBoard();
  await ana.open(boardId);
  // The browser deletes the cookie when it expires.
  await ana.context.clearCookies({ name: 'canvasly_access' });
  await ana.context.setOffline(true);
  await ana.expectStatus('Offline');
  await ana.context.setOffline(false);
  await ana.expectStatus('Connected');
  expect((await ana.context.cookies()).map(({ name }) => name)).toContain('canvasly_access');

  const otherTab = await ana.context.newPage();
  await otherTab.goto('/');
  await otherTab.getByRole('button', { name: 'Sign out' }).click();
  await expect(otherTab.getByRole('link', { name: 'Sign in' })).toBeVisible();
  await expect(ana.page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});
