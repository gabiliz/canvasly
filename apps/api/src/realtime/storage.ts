/** How a board is stored: a snapshot, plus the updates that are not in it yet. */
import * as Y from 'yjs';
import { Prisma } from '../../generated/prisma/client.ts';
import type { Db } from '../db.ts';

/** Keeps the list of ids in one query. More rows than this wait for the next time. */
const MAX_ROWS_PER_COMPACTION = 5000;

const byId = { id: 'asc' } as const;

export interface StoredBoard {
  /** Apply all of them, in any order. */
  readonly updates: readonly Uint8Array[];
  /** How many updates are not in the snapshot. */
  readonly rows: number;
}

export async function loadBoard(db: Db, boardId: string): Promise<StoredBoard> {
  // The updates go first. If another instance compacts between the two reads, we get some updates
  // twice, which is harmless. The other way around we would miss them.
  const rows = await db.boardUpdate.findMany({
    where: { boardId },
    orderBy: byId,
    select: { data: true },
  });
  const snapshot = await db.boardSnapshot.findUnique({ where: { boardId } });
  const updates = rows.map((row) => row.data);
  return { updates: snapshot ? [snapshot.state, ...updates] : updates, rows: rows.length };
}

/** Does nothing when the board was deleted. */
export async function appendUpdate(db: Db, boardId: string, update: Uint8Array): Promise<void> {
  await ignoreDeletedBoard(
    db.$transaction([
      db.board.updateMany({ where: { id: boardId }, data: { updatedAt: new Date() } }),
      db.boardUpdate.create({ data: { boardId, data: new Uint8Array(update) } }),
    ]),
  );
}

/**
 * Folds the stored updates into the snapshot. `state` is what the room has in memory: normally the
 * same, but it also saves the changes of an instance that died before storing them.
 */
export async function compactBoard(db: Db, boardId: string, state: Uint8Array): Promise<void> {
  const compaction = db.$transaction(
    async (tx) => {
      // One instance at a time. The reads come after the lock, and in the default isolation level
      // each one sees what is committed by then, so the second instance starts from the first's work.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${boardId}, 0))`;
      const snapshot = await tx.boardSnapshot.findUnique({ where: { boardId } });
      const rows = await tx.boardUpdate.findMany({
        where: { boardId },
        orderBy: byId,
        take: MAX_ROWS_PER_COMPACTION,
      });

      // A document, and not `Y.mergeUpdates`, because it drops the content of what was overwritten.
      const doc = new Y.Doc();
      if (snapshot) Y.applyUpdate(doc, snapshot.state);
      for (const row of rows) Y.applyUpdate(doc, row.data);
      Y.applyUpdate(doc, state);
      const merged = new Uint8Array(Y.encodeStateAsUpdate(doc));
      doc.destroy();

      await tx.boardSnapshot.upsert({
        where: { boardId },
        create: { boardId, state: merged },
        update: { state: merged, version: { increment: 1 } },
      });
      // By id, and not "up to the last id": a smaller id can still be committed after our read.
      await tx.boardUpdate.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } });
    },
    { maxWait: 10_000, timeout: 30_000 },
  );
  await ignoreDeletedBoard(compaction);
}

async function ignoreDeletedBoard(work: Promise<unknown>): Promise<void> {
  try {
    await work;
  } catch (error) {
    const isForeignKeyError =
      error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003';
    if (!isForeignKeyError) throw error;
  }
}
