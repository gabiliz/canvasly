/**
 * One open board on this instance. The document is only here to answer sync steps and to build
 * snapshots: merging is up to Yjs, and nothing here looks at the elements.
 */
import { awarenessStateSchema, canEdit } from '@canvasly/shared';
import type { FastifyBaseLogger } from 'fastify';
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from 'y-protocols/awareness';
import * as Y from 'yjs';
import type { Db } from '../db.ts';
import { BoardWriter } from './board-writer.ts';
import { Connection, INTERNAL_ERROR } from './connection.ts';
import type { Fanout, InstanceMessage } from './fanout.ts';
import {
  type AwarenessEntry,
  awarenessMessage,
  decodeAwareness,
  encodeAwareness,
  parseMessage,
  syncStep1Message,
  syncStep2Message,
  updateMessage,
} from './messages.ts';
import { loadBoard } from './storage.ts';

/** A reload or a short network failure should not load the board again. */
const CLOSE_DELAY_MS = 10_000;
/** A browser tab uses one. More than a few would only be a way to flood the board with cursors. */
const MAX_AWARENESS_CLIENTS = 5;

/** Where a change comes from, when it is not from one of our connections. */
const OTHER_INSTANCE = Symbol('other instance');
/** What `y-protocols` uses when a client was silent for 30 seconds. */
const TIMEOUT = 'timeout';

interface AwarenessChange {
  readonly added: number[];
  readonly updated: number[];
  readonly removed: number[];
}

export interface RoomOptions {
  readonly boardId: string;
  readonly db: Db;
  readonly fanout: Fanout;
  readonly log: FastifyBaseLogger;
  /** Nobody is here and everything is stored, so the room can go. */
  readonly onEmpty: () => void;
  /** The document broke, so the next connection needs a new room, when `stored` resolves. */
  readonly onBroken: (stored: Promise<void>) => void;
  /** What a broken room of the same board still has to store. */
  readonly storedBefore: Promise<void> | undefined;
}

export class Room {
  /** Everyone who opens the board waits for the same load. Rejects when it fails. */
  readonly ready: Promise<void>;

  readonly #options: RoomOptions;
  readonly #doc = new Y.Doc();
  readonly #awareness = new Awareness(this.#doc);
  readonly #writer: BoardWriter;
  /** Everyone who keeps the room open, including who is still waiting for the load. */
  readonly #members = new Set<Connection>();
  /** The members that get messages. */
  readonly #listening = new Set<Connection>();
  /** Which of our connections each awareness client id belongs to. */
  readonly #owners = new Map<number, Connection>();
  #closeTimer: NodeJS.Timeout | undefined;
  #destroyed = false;

  constructor(options: RoomOptions) {
    this.#options = options;
    this.#writer = new BoardWriter(options.db, options.boardId, this.#doc, options.log);
    // The server is not a participant.
    this.#awareness.setLocalState(null);
    this.#awareness.on('update', this.#onAwareness);
    this.ready = this.#load();
  }

  /** Keeps the room open. Call `listen` when `ready` resolves. */
  join(connection: Connection): void {
    clearTimeout(this.#closeTimer);
    this.#members.add(connection);
    connection.onClose(() => this.#leave(connection));
  }

  /** Starts the exchange with a client. */
  listen(connection: Connection): void {
    this.#listening.add(connection);
    connection.send(syncStep1Message(this.#doc));
    const present = [...this.#awareness.states.keys()];
    if (present.length > 0)
      connection.send(awarenessMessage(encodeAwarenessUpdate(this.#awareness, present)));
    connection.receive((message) => this.#receive(connection, message));
  }

  /** Compares what we have with the other instances, after a time when messages may be lost. */
  announce(): void {
    this.#publish({ type: 'hello', payload: Y.encodeStateVector(this.#doc) });
    this.#publish({ type: 'awareness', payload: this.#ownAwareness() });
  }

  /**
   * Stores what is pending. The connections must be closed by now. It does not wait for a load,
   * which has nothing to store and can take long when Redis is down.
   */
  async shutdown(limit: number): Promise<void> {
    await this.#writer.drain(limit);
    this.destroy();
  }

  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    clearTimeout(this.#closeTimer);
    this.#options.fanout.unsubscribe(this.#options.boardId, this.#receiveFromInstance);
    this.#awareness.off('update', this.#onAwareness);
    this.#doc.destroy();
  }

  async #load(): Promise<void> {
    const { boardId, db, fanout, storedBefore } = this.#options;
    await storedBefore;
    if (this.#destroyed) return;
    // Subscribing first closes the gap: what is published while we read is applied too. Changes that
    // were already published but not stored yet come with the answers to `announce`.
    await fanout.subscribe(boardId, this.#receiveFromInstance);
    const { updates, rows } = await loadBoard(db, boardId);
    for (const update of updates) Y.applyUpdate(this.#doc, update);
    this.#writer.loaded(rows);
    this.announce();
  }

  #leave(connection: Connection): void {
    this.#members.delete(connection);
    this.#listening.delete(connection);
    const clients = this.#clientsOf(connection);
    removeAwarenessStates(this.#awareness, clients, connection);
    for (const client of clients) this.#owners.delete(client);
    this.#closeIfEmpty();
  }

  #closeIfEmpty(): void {
    clearTimeout(this.#closeTimer);
    if (this.#destroyed || this.#members.size > 0) return;
    this.#closeTimer = setTimeout(async () => {
      await this.#writer.settle();
      // Someone may have come back while we were saving, or Postgres is down and we must hold on.
      if (this.#members.size > 0 || this.#destroyed) return;
      if (this.#writer.hasPending) this.#closeIfEmpty();
      else this.#options.onEmpty();
    }, CLOSE_DELAY_MS);
  }

  /** Throws when the message is malformed. */
  #receive(connection: Connection, data: Uint8Array): void {
    const message = parseMessage(data);
    if (message.type === 'syncStep1')
      connection.send(syncStep2Message(this.#doc, message.stateVector));
    else if (message.type === 'awareness') this.#receiveAwareness(connection, message.update);
    else if (connection.access && canEdit(connection.access.role)) {
      // Yjs integrates an update while it reads it, so a truncated one would be half applied.
      Y.decodeUpdate(message.update);
      const isComplete = this.#applyFromClient(message.update, connection);
      // The answer has everything we miss. If even an answer is incomplete, asking again is no use.
      if (!isComplete && message.type === 'update') connection.send(syncStep1Message(this.#doc));
    }
  }

  readonly #receiveFromInstance = ({ type, payload }: InstanceMessage, from: string): void => {
    if (type === 'update') this.#applyFromInstance(payload);
    else if (type === 'awareness') applyAwarenessUpdate(this.#awareness, payload, OTHER_INSTANCE);
    else {
      this.#publish({ type: 'update', payload: Y.encodeStateAsUpdate(this.#doc, payload) }, from);
      if (type === 'syncStep1') return;
      // We may have missed something as well, so we ask back.
      this.#publish({ type: 'syncStep1', payload: Y.encodeStateVector(this.#doc) }, from);
      this.#publish({ type: 'awareness', payload: this.#ownAwareness() }, from);
    }
  };

  /**
   * Yjs keeps a change that depends on one it has not seen, and only finds out if it is valid when
   * the other arrives. From a client we drop it, so that nothing unchecked is stored or relayed.
   * Returns whether nothing was dropped.
   */
  #applyFromClient(update: Uint8Array, connection: Connection): boolean {
    const { store } = this.#doc;
    // Yjs changes the object in place.
    const structs = store.pendingStructs && {
      ...store.pendingStructs,
      missing: new Map(store.pendingStructs.missing),
    };
    const deletions = store.pendingDs;
    if (!this.#apply(update, connection)) return true;
    store.pendingStructs = structs;
    store.pendingDs = deletions;
    return false;
  }

  #applyFromInstance(update: Uint8Array): void {
    // The other instance has checked it, and our clients may already have what we are missing.
    if (this.#apply(update, OTHER_INSTANCE)) this.#distribute(update, OTHER_INSTANCE);
  }

  /** Returns whether a part of it has to wait for another change. */
  #apply(update: Uint8Array, origin: unknown): boolean {
    const before = pendingOf(this.#doc);
    // Yjs can also report a change that failed halfway, so nothing leaves until it returns.
    const changes: Uint8Array[] = [];
    const collect = (change: Uint8Array) => changes.push(change);
    this.#doc.on('update', collect);
    try {
      Y.applyUpdate(this.#doc, update, origin);
    } catch (error) {
      this.#break(origin);
      throw error;
    } finally {
      this.#doc.off('update', collect);
    }
    for (const change of changes) this.#distribute(change, origin);
    return pendingOf(this.#doc).some((part, index) => part && !isSame(part, before[index]));
  }

  /**
   * Yjs does not undo what it did before an error, and nothing works on such a document. Everyone
   * else has to connect again. The sender is closed for its message, by who catches the error.
   */
  #break(sender: unknown): void {
    this.#options.onBroken(this.#writer.abandon());
    for (const member of this.#members)
      if (member === sender) this.#leave(member);
      else member.close(INTERNAL_ERROR);
    this.destroy();
  }

  /** Only the instance that got a change from a client publishes and stores it. */
  #distribute(update: Uint8Array, origin: unknown): void {
    this.#broadcast(updateMessage(update), origin);
    if (origin instanceof Connection) {
      this.#publish({ type: 'update', payload: update });
      this.#writer.push(update);
    } else this.#writer.changedElsewhere();
  }

  #receiveAwareness(connection: Connection, update: Uint8Array): void {
    const accepted = decodeAwareness(update).flatMap((entry) => {
      const state = this.#checkState(connection, entry);
      return state === undefined ? [] : [{ ...entry, state }];
    });
    if (accepted.length > 0)
      applyAwarenessUpdate(this.#awareness, encodeAwareness(accepted), connection);
  }

  /** The state to keep, without unknown properties, or `undefined` to drop it. */
  #checkState(connection: Connection, { clientId, clock, state }: AwarenessEntry) {
    const owner = this.#owners.get(clientId);
    if (state === null) return owner === connection ? null : undefined;
    const { data } = awarenessStateSchema.safeParse(state);
    if (data?.user.id !== connection.identity?.userId) return undefined;
    if (data?.user.name !== connection.access?.userName) return undefined;
    if (owner !== connection) {
      // Without an owner here, a client id in use belongs to a connection of another instance.
      const user = owner?.identity?.userId ?? this.#awareness.states.get(clientId)?.user.id;
      if (user !== undefined) {
        // The same user connected again, and the server has not noticed that the old connection is
        // dead. The newer clock tells the other instances, and makes a late goodbye from the old
        // connection too old to count.
        const known = this.#awareness.meta.get(clientId)?.clock ?? -1;
        if (user !== connection.identity?.userId || clock <= known) return undefined;
      }
      if (this.#clientsOf(connection).length >= MAX_AWARENESS_CLIENTS) return undefined;
      this.#owners.set(clientId, connection);
    }
    return data;
  }

  /** `updated` also has the states that only renewed their clock, which keeps them from timing out. */
  readonly #onAwareness = ({ added, updated, removed }: AwarenessChange, origin: unknown) => {
    const present = [...added, ...updated];
    // Whoever takes over a client id on another instance is its owner from then on.
    if (origin === OTHER_INSTANCE) for (const client of present) this.#owners.delete(client);
    const update = encodeAwarenessUpdate(this.#awareness, [...present, ...removed]);
    this.#broadcast(awarenessMessage(update), origin);
    // Each instance notices a timeout by itself.
    if (origin !== OTHER_INSTANCE && origin !== TIMEOUT)
      this.#publish({ type: 'awareness', payload: update });
  };

  #ownAwareness(): Uint8Array {
    const own = [...this.#owners.keys()].filter((client) => this.#awareness.states.has(client));
    return encodeAwarenessUpdate(this.#awareness, own);
  }

  #clientsOf(connection: Connection): number[] {
    return [...this.#owners].flatMap(([client, owner]) => (owner === connection ? [client] : []));
  }

  #broadcast(message: Uint8Array, origin: unknown): void {
    for (const connection of this.#listening) if (connection !== origin) connection.send(message);
  }

  #publish(message: InstanceMessage, to?: string): void {
    this.#options.fanout.publish(this.#options.boardId, message, to);
  }
}

/** Changes that wait for another one: insertions and deletions. */
const pendingOf = ({ store }: Y.Doc) => [store.pendingStructs?.update, store.pendingDs];

const isSame = (a: Uint8Array, b: Uint8Array | null | undefined) =>
  b != null && Buffer.compare(a, b) === 0;
