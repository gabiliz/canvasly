import { randomUUID } from 'node:crypto';
import {
  type Board,
  boardListSchema,
  boardSchema,
  memberListSchema,
  memberSchema,
  type User,
} from '@canvasly/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { Deps } from '../../src/deps.ts';
import { type Stack, startStack } from '../stack.ts';
import { type App, Client, expectError, listen, newEmail } from './client.ts';

type Person = 'owner' | 'editor' | 'viewer' | 'stranger' | 'signedOut';

let stack: Stack;
let app: App;
let deps: Deps;
let otherDeps: Deps;
let clients: Record<Person, Client>;
let users: Record<Exclude<Person, 'signedOut'>, User>;
let board: Board;

beforeAll(async () => {
  stack = await startStack();
  ({ app, deps } = await stack.startApp());
  ({ deps: otherDeps } = await stack.startApp());
  const newClient = () => new Client(app);
  clients = {
    owner: newClient(),
    editor: newClient(),
    viewer: newClient(),
    stranger: newClient(),
    signedOut: newClient(),
  };
  users = {
    owner: await clients.owner.register('Olga'),
    editor: await clients.editor.register('Zoe'),
    viewer: await clients.viewer.register('Vera'),
    stranger: await clients.stranger.register('Sam'),
  };
});
afterAll(() => stack.stop());

const share = (email: string, role: string) =>
  clients.owner.send('POST', `/api/boards/${board.id}/share`, { email, role });
const roleOf = async (user: User) =>
  (await deps.db.boardMember.findFirst({ where: { boardId: board.id, userId: user.id } }))?.role;

beforeEach(async () => {
  const created = await clients.owner.send('POST', '/api/boards', { title: 'Plans' });
  expect(created.statusCode).toBe(201);
  board = boardSchema.strict().parse(created.json());
  await share(users.editor.email, 'editor');
  await share(users.viewer.email, 'viewer');
});

describe('permissions', () => {
  const people: Person[] = ['owner', 'editor', 'viewer', 'stranger', 'signedOut'];
  // The bodies are valid, so the only thing that can refuse a request is who makes it.
  const routes = [
    ['GET', '', undefined, [200, 200, 200, 404, 401]],
    ['PATCH', '', { title: 'New' }, [200, 200, 403, 404, 401]],
    ['DELETE', '', undefined, [204, 403, 403, 404, 401]],
    ['GET', '/members', undefined, [200, 200, 200, 404, 401]],
    ['POST', '/share', 'stranger', [200, 403, 403, 404, 401]],
    ['DELETE', '/members/', 'viewer', [204, 403, 403, 404, 401]],
  ] as const;
  const codes: Record<number, string> = {
    401: 'unauthenticated',
    403: 'forbidden',
    404: 'not_found',
  };

  test.each(routes)('%s /api/boards/:id%s', async (method, path, input, expected) => {
    const url = `/api/boards/${board.id}${path}${input === 'viewer' ? users.viewer.id : ''}`;
    const body = input === 'stranger' ? { email: users.stranger.email, role: 'viewer' } : input;
    const payload = typeof body === 'object' ? body : undefined;
    // The owner goes last, because they may delete what the others ask for.
    for (const person of people.toReversed()) {
      const status = expected[people.indexOf(person)] ?? 0;
      const response = await clients[person].send(method, url, payload);
      const code = codes[status];
      if (code) expectError(response, status, code);
      else expect(response.statusCode, person).toBe(status);
    }
  });

  test('listing and creating boards need a session', async () => {
    const { signedOut } = clients;
    expectError(await signedOut.send('GET', '/api/boards'), 401, 'unauthenticated');
    const post = await signedOut.send('POST', '/api/boards', { title: 'Plans' });
    expectError(post, 401, 'unauthenticated');
  });

  test.each(['not-a-uuid', randomUUID()])('no board has the id %s', async (id) => {
    const { owner } = clients;
    const url = `/api/boards/${id}`;
    const input = { email: users.editor.email, role: 'viewer' };
    for (const response of [
      await owner.send('GET', url),
      await owner.send('PATCH', url, { title: 'New' }),
      await owner.send('DELETE', url),
      await owner.send('GET', `${url}/members`),
      await owner.send('POST', `${url}/share`, input),
      await owner.send('DELETE', `${url}/members/${users.editor.id}`),
    ])
      expectError(response, 404, 'not_found');
  });
});

describe('boards', () => {
  test('creating one makes you its owner', async () => {
    expect(board).toMatchObject({ title: 'Plans', role: 'owner' });
    expect(await roleOf(users.owner)).toBe('owner');
  });

  test('each member sees their own role, and the last changed board first', async () => {
    const newer = boardSchema.parse(
      (await clients.owner.send('POST', '/api/boards', { title: 'Newer' })).json(),
    );
    const list = async (client: Client) =>
      boardListSchema.parse((await client.send('GET', '/api/boards')).json()).boards;
    expect((await list(clients.owner)).slice(0, 2)).toEqual([newer, board]);
    expect((await list(clients.viewer))[0]).toEqual({ ...board, role: 'viewer' });
    expect((await list(clients.stranger)).map(({ id }) => id)).not.toContain(board.id);

    await clients.editor.send('PATCH', `/api/boards/${board.id}`, { title: 'Edited' });
    expect((await list(clients.owner)).slice(0, 2)).toMatchObject([
      { id: board.id, title: 'Edited' },
      { id: newer.id },
    ]);
  });

  test('renaming answers with the new title and the role of who asked', async () => {
    const url = `/api/boards/${board.id}`;
    const response = await clients.editor.send('PATCH', url, { title: '  Edited ' });
    const renamed = boardSchema.strict().parse(response.json());
    expect(renamed).toMatchObject({ id: board.id, title: 'Edited', role: 'editor' });
    expect((await clients.editor.send('GET', url)).json()).toEqual(renamed);
  });

  test('refuses an invalid title', async () => {
    const { owner } = clients;
    const blank = { title: '  ' };
    expectError(await owner.send('POST', '/api/boards', blank), 400, 'invalid_request');
    const url = `/api/boards/${board.id}`;
    expectError(await owner.send('PATCH', url, blank), 400, 'invalid_request');
    expectError(await owner.send('PATCH', url), 400, 'invalid_request');
  });

  test('deleting one removes it for everyone and tells the other instances', async () => {
    const changes = await listen(otherDeps, () => roleOf(users.viewer));
    // The id is announced as it is stored, whatever way it was written in the address.
    const url = `/api/boards/${board.id.toUpperCase()}`;
    expect((await clients.owner.send('DELETE', url)).statusCode).toBe(204);
    await changes.expectNext({ boardId: board.id }, undefined);
    await changes.stop();
    expectError(await clients.viewer.send('GET', url), 404, 'not_found');
  });

  test('changing a board while it is deleted never fails with a 500', async () => {
    const url = `/api/boards/${board.id}`;
    const input = { email: users.stranger.email, role: 'viewer' };
    const responses = await Promise.all([
      clients.owner.send('DELETE', url),
      ...Array.from({ length: 5 }, () => clients.editor.send('PATCH', url, { title: 'New' })),
      ...Array.from({ length: 5 }, () => clients.owner.send('POST', `${url}/share`, input)),
      clients.owner.send('DELETE', url),
    ]);
    for (const { statusCode } of responses) expect([200, 204, 404]).toContain(statusCode);
  });
});

describe('members', () => {
  test('lists the owner first, without private data', async () => {
    const response = await clients.viewer.send('GET', `/api/boards/${board.id}/members`);
    const { members } = memberListSchema.parse(response.json());
    expect(response.json()).toEqual({ members });
    expect(members).toEqual([
      { user: users.owner, role: 'owner' },
      { user: users.editor, role: 'editor' },
      { user: users.viewer, role: 'viewer' },
    ]);
  });

  test('sharing adds a member, sharing again changes the role, and both are announced', async () => {
    const changes = await listen(otherDeps, () => roleOf(users.stranger));
    const added = await share(users.stranger.email.toUpperCase(), 'viewer');
    expect(added.statusCode).toBe(200);
    expect(memberSchema.strict().parse(added.json())).toEqual({
      user: users.stranger,
      role: 'viewer',
    });
    await changes.expectNext({ boardId: board.id }, 'viewer');

    expect((await share(users.stranger.email, 'editor')).json()).toMatchObject({ role: 'editor' });
    await changes.expectNext({ boardId: board.id }, 'editor');
    await changes.stop();
  });

  test('simultaneous invitations of one person all succeed', async () => {
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => share(users.stranger.email, 'viewer')),
    );
    expect(responses.map(({ statusCode }) => statusCode)).toEqual([200, 200, 200, 200, 200]);
  });

  test('refuses an unknown email, an invalid body and a second owner', async () => {
    expectError(await share(newEmail(), 'viewer'), 404, 'user_not_found');
    expectError(await share('nobody', 'viewer'), 400, 'invalid_request');
    expectError(await share(users.editor.email, 'owner'), 400, 'invalid_request');
    expect(await roleOf(users.editor)).toBe('editor');
  });

  test('the owner cannot change or remove themselves', async () => {
    expectError(await share(users.owner.email, 'viewer'), 400, 'invalid_request');
    for (const id of [users.owner.id, users.owner.id.toUpperCase()]) {
      const url = `/api/boards/${board.id}/members/${id}`;
      expectError(await clients.owner.send('DELETE', url), 400, 'invalid_request');
    }
    expect(await roleOf(users.owner)).toBe('owner');
  });

  test('removing a member ends their access and is announced', async () => {
    const changes = await listen(otherDeps, () => roleOf(users.editor));
    const url = `/api/boards/${board.id}/members/${users.editor.id}`;
    expect((await clients.owner.send('DELETE', url)).statusCode).toBe(204);
    await changes.expectNext({ boardId: board.id }, undefined);
    await changes.stop();
    const get = await clients.editor.send('GET', `/api/boards/${board.id}`);
    expectError(get, 404, 'not_found');
    // Two tabs of the owner may remove the same person.
    expect((await clients.owner.send('DELETE', url)).statusCode).toBe(204);
  });

  test('refuses a member id that is not a UUID', async () => {
    const url = `/api/boards/${board.id}/members/someone`;
    expectError(await clients.owner.send('DELETE', url), 400, 'invalid_request');
  });
});

test('a title with a null character is refused before it reaches Postgres', async () => {
  const response = await clients.owner.send('POST', '/api/boards', { title: 'Plans\u0000' });
  expectError(response, 400, 'invalid_request');
});
