/** What the tests need to use a board like the web app does, over a real WebSocket. */
import { ELEMENTS_MAP, MESSAGE_AWARENESS, MESSAGE_SYNC, type Role } from '@canvasly/shared';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { vi } from 'vitest';
import { type ClientOptions, WebSocket } from 'ws';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness';
import { messageYjsSyncStep2, readSyncMessage, writeSyncStep1 } from 'y-protocols/sync';
import * as Y from 'yjs';
import { ACCESS_COOKIE, type Identity, signAccessToken } from '../../src/access.ts';
import type { Config } from '../../src/config.ts';
import type { Deps } from '../../src/deps.ts';
import { ORIGIN, type Stack } from '../stack.ts';

export const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const eventually = (check: () => unknown, timeout = 5000) =>
  vi.waitFor(check, { timeout, interval: 20 });

export interface Instance {
  readonly app: Awaited<ReturnType<Stack['startApp']>>['app'];
  readonly deps: Deps;
  readonly url: string;
}

export async function startInstance(stack: Stack, changes?: Partial<Config>): Promise<Instance> {
  const { app, deps } = await stack.startApp(changes);
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  return { app, deps, url: address.replace('http', 'ws') };
}

export interface TestUser extends Identity {
  readonly name: string;
}

export async function createUser({ db }: Deps, name = 'Ana'): Promise<TestUser> {
  const user = await db.user.create({
    data: { name, email: `${crypto.randomUUID()}@example.com`, passwordHash: 'hash' },
  });
  const session = await db.session.create({
    data: { userId: user.id, tokenHash: 'hash', expiresAt: new Date(Date.now() + 3_600_000) },
  });
  return { userId: user.id, sessionId: session.id, name };
}

/** A new board, owned by the first user. */
export async function createBoard(
  { db }: Deps,
  owner: TestUser,
  members: readonly (readonly [TestUser, Role])[] = [],
): Promise<string> {
  const rows = [[owner, 'owner'] as const, ...members];
  const board = await db.board.create({
    data: {
      title: 'Board',
      ownerId: owner.userId,
      members: { create: rows.map(([user, role]) => ({ userId: user.userId, role })) },
    },
  });
  return board.id;
}

export function encodeMessage(type: number, write: (encoder: encoding.Encoder) => void) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, type);
  write(encoder);
  return encoding.toUint8Array(encoder);
}

export const awarenessMessage = (update: Uint8Array) =>
  encodeMessage(MESSAGE_AWARENESS, (encoder) => encoding.writeVarUint8Array(encoder, update));

export const stateOf = (user: TestUser, x = 0) => ({
  user: { id: user.userId, name: user.name },
  cursor: { x, y: 0 },
  view: { x: 0, y: 0, zoom: 1 },
});

export class TestClient {
  readonly doc = new Y.Doc();
  readonly awareness = new Awareness(this.doc);
  readonly socket: WebSocket;
  /** The first sync step 2 arrived. */
  readonly synced: Promise<void>;
  /** The close code. */
  readonly closed: Promise<number>;
  received = 0;

  constructor(url: string, options: ClientOptions) {
    this.socket = new WebSocket(url, options);
    this.awareness.setLocalState(null);
    this.closed = new Promise((resolve) => {
      this.socket.on('close', (code) => {
        this.awareness.destroy();
        resolve(code);
      });
    });
    this.socket.on('error', () => {});
    this.synced = new Promise((resolve) => {
      this.socket.on('message', (data: Buffer) => {
        this.received += 1;
        const decoder = decoding.createDecoder(data);
        if (decoding.readVarUint(decoder) === MESSAGE_AWARENESS) {
          applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(decoder), this);
          return;
        }
        let step: number | undefined;
        const reply = encodeMessage(MESSAGE_SYNC, (encoder) => {
          step = readSyncMessage(decoder, encoder, this.doc, this);
        });
        if (reply.length > 1) this.send(reply);
        if (step === messageYjsSyncStep2) resolve();
      });
    });
    this.socket.on('open', () => {
      this.send(encodeMessage(MESSAGE_SYNC, (encoder) => writeSyncStep1(encoder, this.doc)));
    });
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== this) this.sendUpdate(update);
    });
    this.awareness.on('update', (_change: unknown, origin: unknown) => {
      if (origin === 'local')
        this.send(awarenessMessage(encodeAwarenessUpdate(this.awareness, [this.doc.clientID])));
    });
  }

  get elements() {
    return this.doc.getMap<unknown>(ELEMENTS_MAP);
  }

  /** The awareness states of the others. */
  get others() {
    const states = new Map(this.awareness.states);
    states.delete(this.doc.clientID);
    return [...states.values()];
  }

  send(message: Uint8Array | string): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(message);
  }

  sendUpdate(update: Uint8Array): void {
    this.send(
      encodeMessage(MESSAGE_SYNC, (encoder) => {
        encoding.writeVarUint(encoder, 2);
        encoding.writeVarUint8Array(encoder, update);
      }),
    );
  }

  async close(): Promise<void> {
    this.socket.close();
    await this.closed;
  }
}

export async function connect(
  { url, deps }: Instance,
  boardId: string,
  user: Identity | null,
  options: ClientOptions = {},
): Promise<TestClient> {
  const cookie = user && `${ACCESS_COOKIE}=${await signAccessToken(deps, user)}`;
  return new TestClient(`${url}/ws/boards/${boardId}`, {
    headers: { origin: ORIGIN, ...(cookie && { cookie }) },
    ...options,
  });
}

/** Connects and waits for the board. */
export async function open(instance: Instance, boardId: string, user: Identity) {
  const client = await connect(instance, boardId, user);
  await Promise.race([
    client.synced,
    client.closed.then((code) => Promise.reject(new Error(`Closed with ${code}`))),
  ]);
  return client;
}
