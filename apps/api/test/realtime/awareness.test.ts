/** Awareness: who is on the board, and that nobody can pretend to be someone else. */
import { afterAll, beforeAll, expect, test } from 'vitest';
import { encodeAwareness } from '../../src/realtime/messages.ts';
import { type Stack, startStack } from '../stack.ts';
import {
  awarenessMessage,
  createBoard,
  createUser,
  eventually,
  type Instance,
  open,
  startInstance,
  stateOf,
  type TestUser,
  wait,
} from './client.ts';

let stack: Stack;
let one: Instance;
let two: Instance;
let owner: TestUser;
let guest: TestUser;
beforeAll(async () => {
  stack = await startStack();
  [one, two] = await Promise.all([startInstance(stack), startInstance(stack)]);
  [owner, guest] = await Promise.all([createUser(one.deps, 'Ana'), createUser(one.deps, 'Bia')]);
});
afterAll(() => stack.stop());

const board = () => createBoard(one.deps, owner, [[guest, 'editor']]);

test('awareness reaches every instance and goes away with the connection', async () => {
  const boardId = await board();
  const [a, b, c] = await Promise.all([
    open(one, boardId, owner),
    open(one, boardId, guest),
    open(two, boardId, guest),
  ]);
  a.awareness.setLocalState(stateOf(owner, 7));
  await eventually(() => {
    expect(b.others).toEqual([stateOf(owner, 7)]);
    expect(c.others).toEqual([stateOf(owner, 7)]);
  });
  // Someone who arrives later sees who is here, also on an instance that had the board closed.
  const three = await startInstance(stack);
  const [late, lateElsewhere] = await Promise.all([
    open(two, boardId, guest),
    open(three, boardId, guest),
  ]);
  await eventually(() => {
    expect(late.others).toEqual([stateOf(owner, 7)]);
    expect(lateElsewhere.others).toEqual([stateOf(owner, 7)]);
  });
  // Without a goodbye, like a browser that crashed.
  a.socket.terminate();
  await eventually(() => {
    for (const client of [b, c, late, lateElsewhere]) expect(client.others).toEqual([]);
  });
});

test('a viewer has a cursor too', async () => {
  const viewer = await createUser(one.deps, 'Vi');
  const boardId = await createBoard(one.deps, owner, [[viewer, 'viewer']]);
  const [a, v] = await Promise.all([open(one, boardId, owner), open(one, boardId, viewer)]);
  v.awareness.setLocalState(stateOf(viewer));
  await eventually(() => expect(a.others).toEqual([stateOf(viewer)]));
});

test('spoofed awareness is dropped', async () => {
  const boardId = await board();
  const [victim, attacker, remote, watcher] = await Promise.all([
    open(one, boardId, owner),
    open(one, boardId, guest),
    open(two, boardId, guest),
    open(two, boardId, owner),
  ]);
  victim.awareness.setLocalState(stateOf(owner));
  await eventually(() => {
    expect(attacker.others).toHaveLength(1);
    expect(remote.others).toHaveLength(1);
  });

  const mine = stateOf(guest);
  const id = victim.doc.clientID;
  const attempts = [
    // Someone else's id or name, and states that do not match the schema.
    { clientId: 1, clock: 1, state: stateOf(owner) },
    { clientId: 2, clock: 1, state: { ...mine, user: { ...mine.user, name: owner.name } } },
    { clientId: 3, clock: 1, state: { ...mine, cursor: 'here' } },
    { clientId: 4, clock: 1, state: 'hello' },
    // Taking or removing the cursor of another connection.
    { clientId: id, clock: 99, state: mine },
    { clientId: id, clock: 99, state: null },
  ];
  for (const client of [attacker, remote]) {
    client.send(awarenessMessage(encodeAwareness(attempts)));
    client.send(awarenessMessage(encodeAwareness(attempts.slice(-1))));
  }
  // Messages keep their order, so when these arrive the attempts were handled. Extra data is cut.
  const extra = { ...mine, extra: 'x'.repeat(1000) };
  attacker.send(awarenessMessage(encodeAwareness([{ clientId: 10, clock: 1, state: extra }])));
  remote.send(awarenessMessage(encodeAwareness([{ clientId: 11, clock: 1, state: mine }])));
  await eventually(() => expect(watcher.others).toHaveLength(3));
  expect(new Map(watcher.awareness.states)).toEqual(
    new Map<number, unknown>([
      [id, stateOf(owner)],
      [10, mine],
      [11, mine],
    ]),
  );
});

test('an instance that dies does not leave its cursors behind', async () => {
  const boardId = await board();
  const dying = await startInstance(stack);
  const [ghost, watcher] = await Promise.all([
    open(dying, boardId, owner),
    open(one, boardId, guest),
  ]);
  ghost.awareness.setLocalState(stateOf(owner));
  await eventually(() => expect(watcher.others).toHaveLength(1));
  // It cannot tell anyone that its client left.
  dying.deps.redis.disconnect();
  ghost.socket.terminate();
  // The watcher's own awareness would hide what the server does, so only its messages count.
  const late = async () => {
    const client = await open(one, boardId, guest);
    await wait(100);
    const states = client.others;
    await client.close();
    return states;
  };
  expect(await late()).toHaveLength(1);
  await wait(34_000);
  expect(await late()).toEqual([]);
  await dying.deps.redis.connect();
}, 60_000);
