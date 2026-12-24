import { type CopyId, getDisk, type StoredBoard } from './disk.ts';

/** A browser can take forever to open a database, such as when another tab does not let go. */
const DISK_LIMIT = 3_000;

/** Rejects when it takes too long. The signal tells what is still running to stop. */
export async function withDiskLimit<T>(use: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error('The disk did not answer');
      abort.abort(error);
      reject(error);
    }, DISK_LIMIT);
  });
  try {
    return await Promise.race([use(abort.signal), limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** The board as it was when this user last had it, if this device has edits that were not sent. */
export async function findUnsent(id: CopyId): Promise<StoredBoard | null> {
  const disk = getDisk();
  if (!disk) return null;
  try {
    const copy = await withDiskLimit(() => disk.read(id));
    return copy && copy.marks.length > 0 ? copy.board : null;
  } catch {
    // A copy that cannot be read cannot be shown or sent either.
    return null;
  }
}

/** Titles of the boards with edits of this user that were not sent. */
export async function unsentBoards(userId: string): Promise<string[]> {
  const boards = await Promise.all(
    (await boardsWithCopy(userId)).map((boardId) => findUnsent({ userId, boardId })),
  );
  return boards.flatMap((board) => board?.title ?? []);
}

/** If the browser does not do it in time, it does it later, before anyone can open the copy. */
export async function deleteCopy(id: CopyId): Promise<void> {
  const disk = getDisk();
  if (disk) await withDiskLimit(() => disk.remove(id)).catch(() => {});
}

export async function deleteCopies(userId: string): Promise<void> {
  const boards = await boardsWithCopy(userId);
  await Promise.all(boards.map((boardId) => deleteCopy({ userId, boardId })));
}

async function boardsWithCopy(userId: string): Promise<string[]> {
  const disk = getDisk();
  if (!disk) return [];
  return withDiskLimit(() => disk.boards(userId)).catch(() => []);
}
