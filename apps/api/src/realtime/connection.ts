/** One client of a board: its socket, who it is, and the limits that protect the server from it. */
import { CLOSE_CODES, MAX_MESSAGE_BYTES, type Role } from '@canvasly/shared';
import type { WebSocket } from '@fastify/websocket';
import type { Identity } from '../access.ts';

const MESSAGES_PER_SECOND = 60;
const MESSAGE_BURST = 240;
/** A client this far behind is not reading. It can reconnect and get only what it misses. */
const MAX_BUFFERED_BYTES = 4 * MAX_MESSAGE_BYTES;
/** What a client may send before the server is ready to read it. */
const MAX_QUEUED_BYTES = 2 * MAX_MESSAGE_BYTES;

/** Standard close codes, for what `CLOSE_CODES` does not cover. */
export const GOING_AWAY = 1001;
export const INTERNAL_ERROR = 1011;
const MALFORMED = 1007;

export interface Access {
  readonly role: Role;
  readonly userName: string;
}

export class Connection {
  /** Known once the access token is checked. */
  identity: Identity | undefined;
  /** Known once the board and the role are checked. */
  access: Access | undefined;
  /** Settles when the first access check ends, whatever its result. */
  authorized: Promise<unknown> = Promise.resolve();

  readonly #socket: WebSocket;
  readonly #closeListeners: (() => void)[] = [];
  #closed = false;
  #answeredPing = true;
  #handler: ((message: Uint8Array) => void) | undefined;
  #queue: Uint8Array[] = [];
  #queuedBytes = 0;
  #tokens = MESSAGE_BURST;
  #refilledAt = performance.now();

  /** Listens right away, so nothing that arrives during the access check is lost. */
  constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.on('message', (data, isBinary) => {
      if (this.#closed) return;
      if (!this.#takeToken()) this.close(CLOSE_CODES.rateLimited);
      else if (!isBinary || !(data instanceof Uint8Array)) this.close(MALFORMED);
      else if (this.#handler) this.#handle(this.#handler, data);
      else this.#enqueue(data);
    });
    socket.on('pong', () => {
      this.#answeredPing = true;
    });
    socket.on('close', () => this.#finish());
  }

  get closed(): boolean {
    return this.#closed;
  }

  onClose(listener: () => void): void {
    this.#closeListeners.push(listener);
  }

  /** Handles the messages that waited, then each new one. If the handler throws, it is malformed. */
  receive(handler: (message: Uint8Array) => void): void {
    this.#handler = handler;
    const queue = this.#queue;
    this.#queue = [];
    for (const message of queue) this.#handle(handler, message);
  }

  send(message: Uint8Array): void {
    if (this.#closed) return;
    if (this.#socket.bufferedAmount > MAX_BUFFERED_BYTES) this.#drop();
    else this.#socket.send(message);
  }

  /** Drops the connection if it did not answer the previous ping. */
  ping(): void {
    if (this.#closed) return;
    if (!this.#answeredPing) {
      this.#drop();
      return;
    }
    this.#answeredPing = false;
    this.#socket.ping();
  }

  close(code: number): void {
    if (this.#closed) return;
    this.#socket.close(code);
    this.#finish();
  }

  /** Without a close message, which a client that does not read would never get. */
  #drop(): void {
    this.#socket.terminate();
    this.#finish();
  }

  /** The others should not wait for the closing handshake to see this client leave. */
  #finish(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#queue = [];
    for (const listener of this.#closeListeners) listener();
  }

  #handle(handler: (message: Uint8Array) => void, message: Uint8Array): void {
    if (this.#closed) return;
    try {
      handler(message);
    } catch {
      // The error may quote the message, so it is not logged.
      this.close(MALFORMED);
    }
  }

  #enqueue(message: Uint8Array): void {
    this.#queuedBytes += message.byteLength;
    if (this.#queuedBytes > MAX_QUEUED_BYTES) this.close(CLOSE_CODES.rateLimited);
    else this.#queue.push(message);
  }

  #takeToken(): boolean {
    const now = performance.now();
    const refill = ((now - this.#refilledAt) / 1000) * MESSAGES_PER_SECOND;
    this.#tokens = Math.min(MESSAGE_BURST, this.#tokens + refill);
    this.#refilledAt = now;
    if (this.#tokens < 1) return false;
    this.#tokens -= 1;
    return true;
  }
}
