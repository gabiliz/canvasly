/** Stores the updates of one open board, in batches, and folds them into its snapshot. */
import { setTimeout as sleep } from 'node:timers/promises';
import type { FastifyBaseLogger } from 'fastify';
import * as Y from 'yjs';
import type { Db } from '../db.ts';
import { appendUpdate, compactBoard } from './storage.ts';

/** Long enough that a drag does not write one row per message. */
const BATCH_MS = 200;
const MAX_RETRY_MS = 10_000;
const ROWS_PER_SNAPSHOT = 200;

export class BoardWriter {
  readonly #db: Db;
  readonly #doc: Y.Doc;
  readonly #boardId: string;
  readonly #log: FastifyBaseLogger;
  #pending: Uint8Array[] = [];
  #timer: NodeJS.Timeout | undefined;
  #delay = BATCH_MS;
  #rows = 0;
  /** The process is ending, so failures are not tried again. */
  #stopped = false;
  /** The document cannot be trusted any more, so it must not become a snapshot. */
  #broken = false;
  /** Whether the snapshot may be missing something. */
  #stale = false;
  /** One task at a time. Tasks handle their own errors, so this never rejects. */
  #last: Promise<unknown> = Promise.resolve();

  constructor(db: Db, boardId: string, doc: Y.Doc, log: FastifyBaseLogger) {
    this.#db = db;
    this.#boardId = boardId;
    this.#doc = doc;
    this.#log = log;
  }

  get hasPending(): boolean {
    return this.#pending.length > 0;
  }

  /** The board was loaded with this many updates outside its snapshot. */
  loaded(rows: number): void {
    this.#rows += rows;
    this.#stale ||= rows > 0;
  }

  /** Another instance stores this change, but the snapshot is now behind. */
  changedElsewhere(): void {
    this.#stale = true;
  }

  push(update: Uint8Array): void {
    this.#stale = true;
    this.#pending.push(update);
    this.#schedule();
  }

  /** Stores what is pending and brings the snapshot up to date. Returns whether all is stored. */
  settle(): Promise<boolean> {
    return this.#enqueue(async () => {
      const stored = await this.#store();
      if (stored && this.#stale) await this.#compact();
      return stored;
    });
  }

  /** The document broke. Resolves when what was pending from before is stored. */
  async abandon(): Promise<void> {
    this.#broken = true;
    while (!(await this.#enqueue(() => this.#store())) && !this.#stopped) await sleep(this.#delay);
  }

  /** Stores what is pending before the process ends, and gives up after `limit` milliseconds. */
  async drain(limit: number): Promise<void> {
    let expired = false;
    // Races each attempt, because one may never end: Postgres can accept it and not answer.
    const deadline = sleep(limit, false, { ref: false }).then(() => {
      expired = true;
      return false;
    });
    while (!(await Promise.race([this.#enqueue(() => this.#store()), deadline]))) {
      if (expired) {
        this.#log.error({ boardId: this.#boardId }, 'closing with board updates not stored');
        break;
      }
      await sleep(BATCH_MS);
    }
    this.#stopped = true;
    clearTimeout(this.#timer);
  }

  #enqueue(task: () => Promise<boolean>): Promise<boolean> {
    const result = this.#last.then(task);
    this.#last = result;
    return result;
  }

  #schedule(): void {
    if (this.#stopped) return;
    this.#timer ??= setTimeout(() => {
      this.#timer = undefined;
      void this.#enqueue(() => this.#store());
    }, this.#delay);
  }

  async #store(): Promise<boolean> {
    if (!this.hasPending) return true;
    const batch = this.#pending;
    this.#pending = [];
    try {
      await appendUpdate(this.#db, this.#boardId, Y.mergeUpdates(batch));
    } catch (error) {
      this.#log.error({ err: error, boardId: this.#boardId }, 'could not store board updates');
      this.#pending = [...batch, ...this.#pending];
      this.#delay = Math.min(this.#delay * 2, MAX_RETRY_MS);
      this.#schedule();
      return false;
    }
    this.#delay = BATCH_MS;
    this.#rows += 1;
    if (this.#rows >= ROWS_PER_SNAPSHOT) await this.#compact();
    return true;
  }

  /** A failure loses nothing, because the updates stay stored. The next batch tries again. */
  async #compact(): Promise<void> {
    if (this.#broken) return;
    this.#stale = false;
    try {
      await compactBoard(this.#db, this.#boardId, Y.encodeStateAsUpdate(this.#doc));
      this.#rows = 0;
    } catch (error) {
      this.#stale = true;
      this.#log.error({ err: error, boardId: this.#boardId }, 'could not compact a board');
    }
  }
}
