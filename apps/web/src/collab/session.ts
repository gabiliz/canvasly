import { canEdit, type Role, type User } from '@canvasly/shared';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { BoardDocument } from '../canvas/document.ts';
import { warnBeforeLeaving } from './leave-warning.ts';
import { Presence } from './presence.ts';
import { Provider } from './provider.ts';

export interface Session {
  readonly document: BoardDocument;
  readonly presence: Presence;
  readonly connection: Provider['store'];
  readonly close: () => void;
}

interface SessionOptions {
  readonly boardId: string;
  readonly role: Role;
  readonly user: Pick<User, 'id' | 'name'>;
  readonly refreshSession: () => Promise<boolean>;
  readonly onAccessChanged: () => void;
}

/** Everything that lives as long as one user has one board open. */
export function openSession({ boardId, role, user, ...callbacks }: SessionOptions): Session {
  const doc = new Y.Doc();
  const awareness = new Awareness(doc);
  const presence = new Presence(awareness, user);
  const provider = new Provider({
    url: boardUrl(boardId),
    doc,
    awareness,
    canEdit: canEdit(role),
    ...callbacks,
  });
  const stopWarning = warnBeforeLeaving(provider.store);
  return {
    document: new BoardDocument([], doc),
    presence,
    connection: provider.store,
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
