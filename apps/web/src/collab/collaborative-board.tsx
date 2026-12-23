import { canEdit, type Role, type User } from '@canvasly/shared';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { CanvasView } from '../canvas/canvas-view.tsx';
import type { CanvasEngine } from '../canvas/engine.ts';
import styles from './collaboration.module.css';
import { ConnectionStatus, STATUS_LABELS } from './connection-status.tsx';
import { showCursors } from './cursors.ts';
import { Following } from './following.ts';
import { FollowingBanner } from './following-banner.tsx';
import { LeaveDialog } from './leave-dialog.tsx';
import { PeopleList } from './people-list.tsx';
import { openSession, type Session } from './session.ts';

export interface CollaborativeBoardProps {
  readonly boardId: string;
  readonly role: Role;
  readonly user: User;
  /** Gets a new access token. Resolves to whether the user is still signed in. */
  readonly refreshSession: () => Promise<boolean>;
  /** The role changed, the board is gone or access was removed. The page must load it again. */
  readonly onAccessChanged: () => void;
}

/** The board, synchronized with everyone else on it. See docs/contracts/collaboration.md. */
export function CollaborativeBoard({
  boardId,
  role,
  user: { id, name },
  refreshSession,
  onAccessChanged,
}: CollaborativeBoardProps) {
  const [session, setSession] = useState<Session | null>(null);
  const refresh = useEffectEvent(refreshSession);
  const accessChanged = useEffectEvent(onAccessChanged);

  // A new role starts over, because the server refused what a former editor did meanwhile.
  useEffect(() => {
    const opened = openSession({
      boardId,
      role,
      user: { id, name },
      refreshSession: () => refresh(),
      onAccessChanged: () => accessChanged(),
    });
    setSession(opened);
    return () => {
      opened.close();
      setSession(null);
    };
  }, [boardId, role, id, name]);

  return session && <Board session={session} readOnly={!canEdit(role)} />;
}

function Board({ session, readOnly }: { session: Session; readOnly: boolean }) {
  const loaded = useStore(session.connection, (state) => state.loaded);
  const status = useStore(session.connection, (state) => state.status);
  // An empty board would look as if everything on it was lost.
  if (!loaded)
    return (
      <p role="status" className={styles.loading}>
        {status === 'connecting' ? 'Loading the board…' : STATUS_LABELS[status]}
      </p>
    );
  return (
    <CanvasView document={session.document} readOnly={readOnly}>
      {(engine) => <Collaboration engine={engine} session={session} />}
    </CanvasView>
  );
}

function Collaboration({ engine, session }: { engine: CanvasEngine; session: Session }) {
  const { connection, presence } = session;
  const cursors = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState<Following | null>(null);

  useEffect(() => {
    if (!cursors.current) return;
    return showCursors(cursors.current, engine, presence);
  }, [engine, presence]);

  useEffect(() => {
    const created = new Following(engine, presence);
    setFollowing(created);
    return () => {
      created.destroy();
      setFollowing(null);
    };
  }, [engine, presence]);

  return (
    <>
      <div ref={cursors} className={styles.cursors} aria-hidden="true" />
      {following && <FollowingBanner following={following} />}
      <div className={styles.panel}>
        <ConnectionStatus connection={connection} />
        {following && <PeopleList presence={presence} following={following} />}
      </div>
      <LeaveDialog connection={connection} />
    </>
  );
}
