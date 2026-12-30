import { canEdit, type Role, type User } from '@canvasly/shared';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { BoardDocument } from '../canvas/document.ts';
import type { CanvasEngine } from '../canvas/engine.ts';
import { LOOKS } from '../canvas/looks.ts';
import { warnBeforeLeaving } from './leave-warning.ts';
import { type CopyState, OfflineCopy } from './offline-copy.ts';
import { Presence } from './presence.ts';
import { type Access, Provider, type Refusal } from './provider.ts';

export interface Session {
  readonly document: BoardDocument;
  readonly presence: Presence;
  readonly connection: Provider['store'];
  /** Whether there are edits that were not sent, or text being typed. */
  readonly unsent: StoreApi<boolean>;
  /** Whether leaving now would lose some of that, because it is not on disk. */
  readonly atRisk: StoreApi<boolean>;
  readonly copy: StoreApi<CopyState>;
  /** Text gets into the document when its editor closes, so the canvas has to be asked. */
  readonly watchTyping: (engine: CanvasEngine) => () => void;
  readonly close: () => void;
}

interface SessionOptions {
  readonly boardId: string;
  readonly title: () => string;
  readonly role: Role;
  readonly user: Pick<User, 'id' | 'name'>;
  readonly checkAccess: () => Promise<Access>;
  /** Why the edits on this device cannot be sent, when it is known before opening the board. */
  readonly refusal: Refusal | null;
  /** This user has just created the board, and opens it for the first time. */
  readonly isNew: boolean;
}

/** Everything that lives as long as one user has one board open. */
export function openSession(options: SessionOptions): Session {
  const { boardId, title, role, user, checkAccess, refusal, isNew } = options;
  const doc = new Y.Doc();
  const awareness = new Awareness(doc);
  const presence = new Presence(awareness, user);
  const provider = new Provider({
    url: boardUrl(boardId),
    doc,
    awareness,
    canEdit: canEdit(role),
    checkAccess,
  });
  const copy = new OfflineCopy({
    id: { userId: user.id, boardId },
    doc,
    board: () => ({ title: title(), role }),
    server: provider,
  });
  const document = new BoardDocument([], doc);
  const unsent = createStore(() => false);
  const atRisk = createStore(() => false);
  let typing = false;
  const updateUnsent = () => {
    const { unsaved } = provider.store.getState();
    const { keeps, saved } = copy.store.getState();
    atRisk.setState(typing || (unsaved && !(keeps && saved)), true);
    unsent.setState(typing || unsaved, true);
  };
  provider.store.subscribe(updateUnsent);
  copy.store.subscribe(updateUnsent);
  let needsLook = isNew && canEdit(role);
  const stopStoring = provider.store.subscribe((state, before) => {
    if (state.status === 'connected' && before.status !== 'connected') copy.boardLoaded();
    if (before.unsaved && !state.unsaved) copy.confirmed();
    // Only now does the document have what is on the server. The board can show before that, from the
    // copy on this device. This is the last step, because it is an edit, and calls this again.
    if (needsLook && state.status === 'connected') {
      needsLook = false;
      document.startWith(LOOKS.studio.settings);
    }
  });
  const stopWarning = warnBeforeLeaving(atRisk);
  copy.load((stored) => provider.start({ ...stored, refusal }));
  return {
    document,
    presence,
    connection: provider.store,
    unsent,
    atRisk,
    copy: copy.store,
    watchTyping: (engine) => {
      const update = () => {
        typing = engine.store.getState().hasTyped;
        updateUnsent();
      };
      const unsubscribe = engine.store.subscribe((state, before) => {
        if (state.hasTyped !== before.hasTyped) update();
      });
      update();
      return () => {
        unsubscribe();
        typing = false;
        updateUnsent();
      };
    },
    close: () => {
      stopWarning();
      // Before the provider, which forgets what was not confirmed. The copy has to remember it.
      stopStoring();
      provider.destroy();
      copy.close();
      presence.destroy();
      // Also destroys the awareness.
      doc.destroy();
    },
  };
}

function boardUrl(boardId: string): string {
  const { host, protocol } = window.location;
  const scheme = protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${host}/ws/boards/${encodeURIComponent(boardId)}`;
}
