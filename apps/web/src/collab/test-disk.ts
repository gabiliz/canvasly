import { onTestFinished } from 'vitest';
import * as Y from 'yjs';
import type { AttachedCopy } from './attached-copy.ts';
// Only types, because the tests replace that module with this one.
import type { CopyId, Disk, Mark, StoredBoard } from './disk.ts';

const copyName = ({ userId, boardId }: CopyId) => `${userId}:${boardId}`;

interface FakeCopy {
  updates: Uint8Array[];
  board: StoredBoard | null;
  readonly marks: Map<number, number>;
  /** One for each tab that has it open. */
  readonly onLost: Set<() => void>;
}

function deleteMarks(copy: FakeCopy, marks: readonly Mark[]): void {
  for (const { tab, edits } of marks)
    if ((copy.marks.get(tab) ?? Number.POSITIVE_INFINITY) <= edits) copy.marks.delete(tab);
}

/** IndexedDB as the app sees it, in memory. */
export class FakeDisk implements Disk {
  readonly copies = new Map<string, FakeCopy>();
  /** Writes fail, as when there is no space left. */
  full = false;
  /** Nothing is ever read, as when another tab blocks the database. */
  stuck = false;
  #paused: (() => void)[] | null = null;

  /** Writes start but do not finish until the function that this returns is called. */
  pauseWrites(): () => Promise<void> {
    const paused: (() => void)[] = [];
    this.#paused = paused;
    return async () => {
      this.#paused = null;
      for (const finish of paused) finish();
      await Promise.resolve();
    };
  }

  marks(id: CopyId): Mark[] {
    const marks = this.copies.get(copyName(id))?.marks ?? [];
    return [...marks].map(([tab, edits]) => ({ tab, edits }));
  }

  async boards(userId: string): Promise<string[]> {
    const start = copyName({ userId, boardId: '' });
    return [...this.copies.keys()]
      .filter((name) => name.startsWith(start))
      .map((name) => name.slice(start.length));
  }

  async read(id: CopyId) {
    if (this.stuck) await new Promise(() => {});
    const copy = this.copies.get(copyName(id));
    return copy ? { board: copy.board, marks: this.marks(id) } : null;
  }

  async removeMarks(id: CopyId, marks: readonly Mark[]): Promise<void> {
    const copy = this.copies.get(copyName(id));
    if (copy) deleteMarks(copy, marks);
  }

  async remove(id: CopyId): Promise<void> {
    const copy = this.copies.get(copyName(id));
    this.copies.delete(copyName(id));
    for (const lose of copy?.onLost ?? []) lose();
  }

  async attach(id: CopyId, doc: Y.Doc, onLost: () => void): Promise<AttachedCopy> {
    const name = copyName(id);
    const copy: FakeCopy = this.copies.get(name) ?? {
      updates: [],
      board: null,
      marks: new Map(),
      onLost: new Set(),
    };
    this.copies.set(name, copy);
    copy.onLost.add(onLost);
    for (const update of copy.updates) Y.applyUpdate(doc, update, this);
    const store = (update: Uint8Array) => {
      if (!this.full) copy.updates.push(update);
    };
    doc.on('update', store);
    const write = async (use: () => void) => {
      const paused = this.#paused;
      if (paused) await new Promise<void>((resolve) => paused.push(resolve));
      if (this.full) throw new Error('QuotaExceededError');
      use();
    };
    return {
      putBoard: (board) =>
        write(() => {
          copy.board = board;
        }),
      putMark: ({ tab, edits }) => write(() => copy.marks.set(tab, edits)),
      removeMarks: (marks) => write(() => deleteMarks(copy, marks)),
      detach: () => {
        copy.onLost.delete(onLost);
        doc.off('update', store);
      },
    };
  }
}

let current: FakeDisk | null = null;

/**
 * Gives this test a disk. The test file has to replace `getDisk` with `getFakeDisk`, and
 * `attachCopy` with `attachFakeCopy`.
 */
export function stubDisk(): FakeDisk {
  current = new FakeDisk();
  onTestFinished(() => {
    current = null;
  });
  return current;
}

export const getFakeDisk = (): Disk | null => current;
export const attachFakeCopy = (id: CopyId, doc: Y.Doc, onLost: () => void) => {
  if (!current) throw new Error('No disk in this test');
  return current.attach(id, doc, onLost);
};
