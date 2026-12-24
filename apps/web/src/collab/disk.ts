import { type Role, roleSchema } from '@canvasly/shared';
import { z } from 'zod';

// Every page can need this file, so it must not import Yjs. What does is in `attached-copy.ts`.

/** One user's copy of one board. Nobody else on this browser gets to see it. */
export interface CopyId {
  readonly userId: string;
  readonly boardId: string;
}

/** Says that a tab has edits in the copy that the server did not confirm. */
export interface Mark {
  readonly tab: number;
  /** Grows with each edit, so another tab can tell whether there are newer ones. */
  readonly edits: number;
}

export interface StoredBoard {
  readonly title: string;
  /** What the user could do on the board when it was stored. */
  readonly role: Role;
}

export interface StoredCopy {
  /** `null` when the board was never loaded completely, so the copy is not worth showing. */
  readonly board: StoredBoard | null;
  readonly marks: readonly Mark[];
}

/** The copies on this device. Everything rejects when the browser does. */
export interface Disk {
  /** Ids of the boards that this user has a copy of. */
  boards(userId: string): Promise<string[]>;
  read(id: CopyId): Promise<StoredCopy | null>;
  /** For a copy that is not open here. Leaves the marks that have newer edits than these. */
  removeMarks(id: CopyId, marks: readonly Mark[]): Promise<void>;
  /** Other tabs that have the copy open lose it, and are told. */
  remove(id: CopyId): Promise<void>;
}

/** The two object stores of `y-indexeddb`. It leaves the second one to the application. */
export const UPDATES_STORE = 'updates';
export const CUSTOM_STORE = 'custom';
export const BOARD_KEY = 'board';
const MARK = 'unsent';
export const markKey = (tab: number): [string, number] => [MARK, tab];

const storedBoardSchema = z.object({ title: z.string(), role: roleSchema });
const markSchema = z.tuple([z.literal(MARK), z.number()]);

const prefix = (userId: string) => `canvasly:${userId}:`;
export const copyName = ({ userId, boardId }: CopyId) => prefix(userId) + boardId;

/** `null` when this browser cannot store copies, or not in a way that they can be found again. */
export function getDisk(): Disk | null {
  try {
    return typeof indexedDB.databases === 'function' ? indexedDbDisk : null;
  } catch {
    // Some browsers throw when the person blocks site data.
    return null;
  }
}

const indexedDbDisk: Disk = {
  boards: async (userId) => {
    const start = prefix(userId);
    const names = (await indexedDB.databases()).map(({ name = '' }) => name);
    return names.filter((name) => name.startsWith(start)).map((name) => name.slice(start.length));
  },

  read: async (id) => {
    const db = await openExisting(copyName(id));
    if (!db) return null;
    try {
      const store = db.transaction(CUSTOM_STORE).objectStore(CUSTOM_STORE);
      const [keys, values] = await Promise.all([
        settled(store.getAllKeys()),
        settled<unknown[]>(store.getAll()),
      ]);
      const board = storedBoardSchema.safeParse(values[keys.indexOf(BOARD_KEY)]);
      return {
        board: board.data ?? null,
        marks: keys.flatMap((key, index) => {
          const { data } = markSchema.safeParse(key);
          return data ? [{ tab: data[1], edits: Number(values[index]) }] : [];
        }),
      };
    } finally {
      db.close();
    }
  },

  removeMarks: async (id, marks) => {
    const db = await openExisting(copyName(id));
    if (!db) return;
    deleteMarks(db.transaction(CUSTOM_STORE, 'readwrite').objectStore(CUSTOM_STORE), marks);
    // It waits for the transaction.
    db.close();
  },

  remove: async (id) => {
    await settled(indexedDB.deleteDatabase(copyName(id)));
  },
};

export function deleteMarks(custom: IDBObjectStore, marks: readonly Mark[]): void {
  for (const { tab, edits } of marks) {
    const request = custom.get(markKey(tab));
    request.onsuccess = () => {
      if (request.result <= edits) custom.delete(markKey(tab));
    };
  }
}

/** Without creating it, which is what opening a database that does not exist does. */
function openExisting(name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    let exists = true;
    request.onupgradeneeded = () => {
      exists = false;
      request.transaction?.abort();
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => (exists ? reject(request.error) : resolve(null));
  });
}

function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
