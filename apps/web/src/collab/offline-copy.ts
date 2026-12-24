import { canEdit } from '@canvasly/shared';
import type * as Y from 'yjs';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { type AttachedCopy, attachCopy } from './attached-copy.ts';
import { withDiskLimit } from './copies.ts';
import { type CopyId, type Disk, getDisk, type Mark, type StoredBoard } from './disk.ts';

export interface CopyState {
  /** The edits are being stored on this device. False when that is not possible, or not any more. */
  readonly keeps: boolean;
  /** Every edit so far is on disk. */
  readonly saved: boolean;
}

/** What was on disk when the board was opened. */
export interface Loaded {
  readonly loaded: boolean;
  /** Some of it did not reach the server, as far as this device knows. */
  readonly unsaved: boolean;
}

interface OfflineCopyOptions {
  readonly id: CopyId;
  readonly doc: Y.Doc;
  readonly board: () => StoredBoard;
  /** The origin of the changes that come from the server. */
  readonly server: unknown;
}

const NOTHING: Loaded = { loaded: false, unsaved: false };

/**
 * Keeps an open board on disk, and which edits the server has not confirmed. When the disk does not
 * work it stops, and the board goes on without it. See ADR 0008.
 */
export class OfflineCopy {
  readonly store: StoreApi<CopyState> = createStore<CopyState>(() => ({
    keeps: false,
    saved: false,
  }));
  readonly #options: OfflineCopyOptions;
  #attached: AttachedCopy | null = null;
  #closed = false;
  #writes = 0;
  #edits = 0;
  /** The marks that the server's next confirmation makes unnecessary, by tab. */
  readonly #marks = new Map<number, Mark>();

  constructor(options: OfflineCopyOptions) {
    this.#options = options;
  }

  /** Tells what the document has from the disk, and at once when there is no disk. */
  load(onLoaded: (loaded: Loaded) => void): void {
    const disk = getDisk();
    if (disk) void this.#tryLoad(disk).then(onLoaded);
    else onLoaded(NOTHING);
  }

  async #tryLoad(disk: Disk): Promise<Loaded> {
    try {
      return await withDiskLimit((signal) => this.#load(disk, signal));
    } catch (error) {
      if (!this.#closed) console.warn('This board is not kept on this device', error);
      return NOTHING;
    }
  }

  async #load(disk: Disk, signal: AbortSignal): Promise<Loaded> {
    const { id, doc, board, server } = this.#options;
    const { role } = board();
    let stored = await disk.read(id);
    if (stored?.board && canEdit(stored.board.role) && !canEdit(role)) {
      // Another tab is still showing them, and asks what to do.
      if (stored.marks.length > 0) return NOTHING;
      // The server may have refused the last edits of a former editor without saying so.
      await disk.remove(id);
      stored = null;
    }
    if (this.#closed || signal.aborted) return NOTHING;
    const attached = await attachCopy(id, doc, this.#lose, signal);
    if (this.#closed || signal.aborted) {
      attached.detach();
      return NOTHING;
    }
    this.#attached = attached;
    // Read before the document, so it has at least the edits that they are about.
    for (const mark of stored?.marks ?? []) this.#marks.set(mark.tab, mark);
    this.store.setState({ keeps: true, saved: true });
    // A viewer's document also changes when `y-indexeddb` brings something from another tab.
    if (canEdit(role))
      doc.on('update', (_: Uint8Array, origin: unknown) => {
        if (origin !== server) this.#onEdit();
      });
    const loaded = Boolean(stored?.board);
    if (loaded) this.boardLoaded();
    return { loaded, unsaved: this.#marks.size > 0 };
  }

  /** The document has the whole board, so from now on the copy is worth showing. */
  boardLoaded(): void {
    this.#write((attached) => attached.putBoard(this.#options.board()));
  }

  /** The server has every edit made so far. */
  confirmed(): void {
    if (this.#marks.size === 0) return;
    const marks = [...this.#marks.values()];
    this.#marks.clear();
    if (this.#attached) this.#write((attached) => attached.removeMarks(marks));
    // The disk failed after it stored them, and they would say that these edits are unsent.
    else
      getDisk()
        ?.removeMarks(this.#options.id, marks)
        .catch(() => {});
  }

  /** Stops storing. What was already being written still gets to the disk. */
  close(): void {
    this.#closed = true;
    this.#attached?.detach();
    this.#attached = null;
  }

  #onEdit(): void {
    const tab = this.#options.doc.clientID;
    this.#edits++;
    const mark = { tab, edits: this.#edits };
    this.#marks.set(tab, mark);
    this.#write((attached) => attached.putMark(mark));
  }

  #write(start: (attached: AttachedCopy) => Promise<void>): void {
    if (!this.#attached) return;
    this.#writes++;
    this.store.setState({ saved: false });
    start(this.#attached).then(() => {
      this.#writes--;
      if (this.#writes === 0 && this.#attached) this.store.setState({ saved: true });
    }, this.#lose);
  }

  readonly #lose = (): void => {
    if (!this.#attached) return;
    this.#attached.detach();
    this.#attached = null;
    this.store.setState({ keeps: false, saved: false });
  };
}
