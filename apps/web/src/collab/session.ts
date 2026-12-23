import { canEdit, type Role, type User } from '@canvasly/shared';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { BoardDocument } from '../canvas/document.ts';
import type { CanvasEngine } from '../canvas/engine.ts';
import { warnBeforeLeaving } from './leave-warning.ts';
import { Presence } from './presence.ts';
import { type Access, Provider } from './provider.ts';

export interface Session {
  readonly document: BoardDocument;
  readonly presence: Presence;
  readonly connection: Provider['store'];
  /** Whether leaving now would lose something: edits that were not sent, or text being typed. */
  readonly unsent: StoreApi<boolean>;
  /** Text gets into the document when its editor closes, so the canvas has to be asked. */
  readonly watchTyping: (engine: CanvasEngine) => () => void;
  readonly close: () => void;
}

interface SessionOptions {
  readonly boardId: string;
  readonly role: Role;
  readonly user: Pick<User, 'id' | 'name'>;
  readonly checkAccess: () => Promise<Access>;
}

/** Everything that lives as long as one user has one board open. */
export function openSession({ boardId, role, user, checkAccess }: SessionOptions): Session {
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
  const unsent = createStore(() => false);
  let typing = false;
  const updateUnsent = () => unsent.setState(typing || provider.store.getState().unsaved, true);
  provider.store.subscribe(updateUnsent);
  const stopWarning = warnBeforeLeaving(unsent);
  return {
    document: new BoardDocument([], doc),
    presence,
    connection: provider.store,
    unsent,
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
      provider.destroy();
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
