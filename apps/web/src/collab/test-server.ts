import { MAX_MESSAGE_BYTES, MESSAGE_AWARENESS, MESSAGE_SYNC } from '@canvasly/shared';
import { createDecoder, readVarUint, readVarUint8Array } from 'lib0/decoding';
import { createEncoder, toUint8Array, writeVarUint, writeVarUint8Array } from 'lib0/encoding';
import { onTestFinished, vi } from 'vitest';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness';
import {
  messageYjsSyncStep1,
  readSyncMessage,
  writeSyncStep1,
  writeUpdate,
} from 'y-protocols/sync';
import * as Y from 'yjs';
import type { Peer } from './presence.ts';

type Kind = 'step 1' | 'step 2' | 'update' | 'awareness';

/** The browser's side of a WebSocket, moved by hand. */
class FakeSocket {
  static readonly OPEN = 1;
  readyState = 0;
  binaryType = '';
  readonly url: string;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: ArrayBuffer }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  readonly #server: FakeServer;

  constructor(url: string, server: FakeServer) {
    this.url = url;
    this.#server = server;
  }

  send(message: Uint8Array): void {
    if (this.readyState !== FakeSocket.OPEN) throw new Error('Not open');
    this.#server.receive(this, message);
  }

  close(): void {
    this.readyState = 3;
  }
}

/** Does what docs/contracts/collaboration.md says, for one client and without a network. */
export class FakeServer {
  readonly doc = new Y.Doc();
  readonly sockets: FakeSocket[] = [];
  /** What the client sent, in order, with the time. */
  readonly received: { kind: Kind; at: number; bytes: number }[] = [];
  /** False for a connection that is dead without anyone noticing. */
  answers = true;
  #awareness = new Awareness(new Y.Doc());

  get socket(): FakeSocket {
    const socket = this.sockets.at(-1);
    if (!socket) throw new Error('Nothing connected');
    return socket;
  }

  /** What the others were last told about the client. */
  get clientStates(): Peer[] {
    return [...this.#awareness.getStates().values()] as Peer[];
  }

  count(kind: Kind): number {
    return this.received.filter((message) => message.kind === kind).length;
  }

  accept(): void {
    const { socket } = this;
    // The states of a closed connection are gone, but not the memory of how new they were.
    for (const id of this.#awareness.getStates().keys()) this.#awareness.states.delete(id);
    socket.readyState = FakeSocket.OPEN;
    socket.onopen?.();
    const encoder = createEncoder();
    writeVarUint(encoder, MESSAGE_SYNC);
    writeSyncStep1(encoder, this.doc);
    this.send(toUint8Array(encoder));
  }

  close(code: number): void {
    const { socket } = this;
    socket.readyState = 3;
    socket.onclose?.({ code });
  }

  send(message: Uint8Array): void {
    this.socket.onmessage?.({ data: new Uint8Array(message).buffer });
  }

  /** Someone else changes the board. */
  change(edit: (doc: Y.Doc) => void): void {
    const before = Y.encodeStateVector(this.doc);
    edit(this.doc);
    const encoder = createEncoder();
    writeVarUint(encoder, MESSAGE_SYNC);
    writeUpdate(encoder, Y.encodeStateAsUpdate(this.doc, before));
    this.send(toUint8Array(encoder));
  }

  sendAwareness(update: Uint8Array): void {
    const encoder = createEncoder();
    writeVarUint(encoder, MESSAGE_AWARENESS);
    writeVarUint8Array(encoder, update);
    this.send(toUint8Array(encoder));
  }

  receive(from: FakeSocket, message: Uint8Array): void {
    // The real one closes after a while, when the client is doing something else.
    if (message.length > MAX_MESSAGE_BYTES) {
      setTimeout(() => from === this.socket && this.close(1009));
      return;
    }
    const decoder = createDecoder(message);
    const log = (kind: Kind) =>
      this.received.push({ kind, at: performance.now(), bytes: message.length });
    if (readVarUint(decoder) === MESSAGE_AWARENESS) {
      log('awareness');
      if (this.answers) applyAwarenessUpdate(this.#awareness, readVarUint8Array(decoder), 'client');
      return;
    }
    if (!this.answers) {
      log((['step 1', 'step 2', 'update'] as const)[readVarUint(decoder)] ?? 'update');
      return;
    }
    const answer = createEncoder();
    writeVarUint(answer, MESSAGE_SYNC);
    const step = readSyncMessage(decoder, answer, this.doc, 'client');
    log((['step 1', 'step 2', 'update'] as const)[step] ?? 'update');
    // It drops what depends on a change that it does not have.
    this.doc.store.pendingStructs = null;
    this.doc.store.pendingDs = null;
    if (step === messageYjsSyncStep1 && from === this.socket) this.send(toUint8Array(answer));
  }
}

/** Replaces `WebSocket` for this test. */
export function stubServer(): FakeServer {
  const server = new FakeServer();
  vi.stubGlobal(
    'WebSocket',
    class {
      static readonly OPEN = FakeSocket.OPEN;
      constructor(url: string) {
        const socket = new FakeSocket(url, server);
        server.sockets.push(socket);
        // biome-ignore lint/correctness/noConstructorReturn: lets the server hold the same object.
        return socket;
      }
    },
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  return server;
}

/** Another person's connection, as the server would relay it. */
export function createPeer(server: FakeServer, user: Peer['user']) {
  const awareness = new Awareness(new Y.Doc());
  onTestFinished(() => awareness.destroy());
  /** The same state again, as the server does for a new connection. */
  const resend = () => server.sendAwareness(encodeAwarenessUpdate(awareness, [awareness.clientID]));
  const send = (state: Record<string, unknown> | null) => {
    awareness.setLocalState(state);
    resend();
  };
  return {
    resend,
    send,
    move: (state: Partial<Peer> = {}) =>
      send({ user, cursor: null, view: { x: 0, y: 0, zoom: 1 }, ...state }),
    leave: () => send(null),
  };
}
