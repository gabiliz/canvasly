/** Messages between the instances that have the same board open, through Redis pub/sub. */
import { randomUUID } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';

/** The numbers go over the wire, so instances of two versions must agree on them. */
const TYPES = ['update', 'awareness', 'hello', 'syncStep1'] as const;

export interface InstanceMessage {
  /**
   * - `update` and `awareness`: what clients send, already checked.
   * - `hello`: a state vector from an instance that may have missed messages.
   * - `syncStep1`: a state vector from an instance that answers a `hello`.
   */
  readonly type: (typeof TYPES)[number];
  readonly payload: Uint8Array;
}
/** `from` is the instance that sent it, to answer only that one. */
export type InstanceListener = (message: InstanceMessage, from: string) => void;

const EVERYONE = '';
const channelOf = (boardId: string) => `canvasly:board:${boardId}`;

export class Fanout {
  readonly #instance = randomUUID();
  readonly #redis: Redis;
  readonly #subscriber: Redis;
  readonly #log: FastifyBaseLogger;
  readonly #listeners = new Map<string, InstanceListener>();
  readonly #onReconnect: () => void;

  /** `onReconnect` also runs on the first connection, when no board is open. */
  constructor(redis: Redis, log: FastifyBaseLogger, onReconnect: () => void) {
    this.#redis = redis;
    this.#log = log;
    this.#onReconnect = onReconnect;
    // We subscribe again ourselves, to know when it is done: answers that arrive before are lost.
    this.#subscriber = redis.duplicate({ autoResubscribe: false });
    this.#subscriber.on('error', (error) => log.error({ err: error }, 'redis subscriber error'));
    this.#subscriber.on('ready', () => void this.#resubscribe());
    this.#subscriber.on('messageBuffer', (channel: Buffer, message: Buffer) =>
      this.#receive(channel.toString(), message),
    );
    redis.on('ready', onReconnect);
  }

  async subscribe(boardId: string, listener: InstanceListener): Promise<void> {
    this.#listeners.set(channelOf(boardId), listener);
    await this.#subscriber.subscribe(channelOf(boardId));
  }

  /** Does nothing when a newer listener took the place of this one. */
  unsubscribe(boardId: string, listener: InstanceListener): void {
    if (this.#listeners.get(channelOf(boardId)) !== listener) return;
    this.#listeners.delete(channelOf(boardId));
    this.#subscriber.unsubscribe(channelOf(boardId)).catch((error: unknown) => {
      this.#log.warn({ err: error, boardId }, 'could not unsubscribe from a board');
    });
  }

  publish(boardId: string, message: InstanceMessage, to = EVERYONE): void {
    // Not worth a queue: when the connection is back, the instances compare what they have.
    if (this.#redis.status !== 'ready') return;
    const encoder = encoding.createEncoder();
    encoding.writeVarString(encoder, this.#instance);
    encoding.writeVarString(encoder, to);
    encoding.writeVarUint(encoder, TYPES.indexOf(message.type));
    encoding.writeVarUint8Array(encoder, message.payload);
    const data = Buffer.from(encoding.toUint8Array(encoder));
    this.#redis.publish(channelOf(boardId), data).catch((error: unknown) => {
      this.#log.warn({ err: error, boardId }, 'could not publish to a board');
    });
  }

  close(): void {
    this.#redis.off('ready', this.#onReconnect);
    this.#subscriber.disconnect();
  }

  async #resubscribe(): Promise<void> {
    if (this.#listeners.size === 0) return;
    try {
      await this.#subscriber.subscribe(...this.#listeners.keys());
      this.#onReconnect();
    } catch (error) {
      // The connection dropped again. The next `ready` tries again.
      this.#log.warn({ err: error }, 'could not subscribe to the open boards');
    }
  }

  #receive(channel: string, data: Uint8Array): void {
    try {
      const decoder = decoding.createDecoder(data);
      const from = decoding.readVarString(decoder);
      const to = decoding.readVarString(decoder);
      if (from === this.#instance || (to !== EVERYONE && to !== this.#instance)) return;
      const type = TYPES[decoding.readVarUint(decoder)];
      if (!type) return;
      this.#listeners.get(channel)?.({ type, payload: decoding.readVarUint8Array(decoder) }, from);
    } catch {
      // The error may quote the message, so it is not logged.
      this.#log.error({ channel }, 'could not read a message from another instance');
    }
  }
}
