import { IndexeddbPersistence } from 'y-indexeddb';
import type * as Y from 'yjs';
import {
  BOARD_KEY,
  type CopyId,
  CUSTOM_STORE,
  copyName,
  deleteMarks,
  type Mark,
  markKey,
  type StoredBoard,
  UPDATES_STORE,
} from './disk.ts';

/**
 * A copy that stores what changes in a document. A write resolves when it is on disk, along with
 * every change made to the document before it, and rejects when some of that could not be stored.
 */
export interface AttachedCopy {
  putBoard(board: StoredBoard): Promise<void>;
  putMark(mark: Mark): Promise<void>;
  /** Except those with newer edits than these. */
  removeMarks(marks: readonly Mark[]): Promise<void>;
  detach(): void;
}

/**
 * Puts what is stored in the document, and stores what changes in it from then on. `onLost` runs
 * when it stops doing so: the disk is full, or the copy was deleted.
 */
export async function attachCopy(
  id: CopyId,
  doc: Y.Doc,
  onLost: () => void,
  signal: AbortSignal,
): Promise<AttachedCopy> {
  const persistence = new IndexeddbPersistence(copyName(id), doc);
  // Closing a database that did not open fails too, and there is nothing to do about it.
  const detach = () => {
    // `y-indexeddb` may be replacing all the updates with this document. Once destroyed it no longer
    // reads those of other tabs into the document, but would still delete them. It only replaces
    // them when there are many.
    Object.defineProperty(persistence, '_dbsize', { get: () => 0, set: () => {} });
    void persistence.destroy().catch(() => {});
  };
  signal.addEventListener('abort', detach, { once: true });
  await Promise.race([
    persistence.whenSynced,
    // `whenSynced` says nothing when it cannot open.
    persistence._db.then(() => new Promise<never>(() => {})),
    new Promise<never>((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
    ),
  ]);
  const { db } = persistence;
  if (!db) throw new Error('The copy was closed while it was loading');

  // `y-indexeddb` ignores failed writes, but the events of every transaction also reach the
  // database. And after closing, its next write would throw in the middle of someone's gesture.
  let lost = false;
  const lose = () => {
    if (lost) return;
    lost = true;
    detach();
    onLost();
  };
  for (const event of ['abort', 'close', 'versionchange']) db.addEventListener(event, lose);

  /**
   * `y-indexeddb` has just written the changes to `updates`. Transactions that share a store run in
   * the order they were created, so this one starts when those are over.
   */
  const write = (use: (custom: IDBObjectStore) => void) =>
    new Promise<void>((resolve, reject) => {
      if (lost) throw new Error('The copy is gone');
      const transaction = db.transaction([UPDATES_STORE, CUSTOM_STORE], 'readwrite', {
        // Otherwise it can count as finished before the system has written it.
        durability: 'strict',
      });
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error ?? new Error('Not stored'));
      transaction.objectStore(UPDATES_STORE).count().onsuccess = () => {
        if (lost) transaction.abort();
        else use(transaction.objectStore(CUSTOM_STORE));
      };
    });

  return {
    putBoard: (board) => write((custom) => custom.put(board, BOARD_KEY)),
    putMark: ({ tab, edits }) => write((custom) => custom.put(edits, markKey(tab))),
    removeMarks: (marks) => write((custom) => deleteMarks(custom, marks)),
    detach,
  };
}
