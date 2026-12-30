import { canEdit, type Role, type User } from '@canvasly/shared';
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { CanvasView } from '../canvas/canvas-view.tsx';
import type { CanvasEngine } from '../canvas/engine.ts';
import styles from './collaboration.module.css';
import { personColor } from './colors.ts';
import { ConnectionStatus, STATUS_LABELS } from './connection-status.tsx';
import { showCursors } from './cursors.ts';
import { Following } from './following.ts';
import { FollowingBanner } from './following-banner.tsx';
import { LeaveDialog } from './leave-dialog.tsx';
import { PeopleList } from './people-list.tsx';
import type { Access, Refusal } from './provider.ts';
import { openSession, type Session } from './session.ts';
import { UnsentNotice } from './unsent-notice.tsx';

export interface CollaborativeBoardProps {
  readonly boardId: string;
  /** To name the board when it can no longer be loaded. */
  readonly title: string;
  readonly role: Role;
  readonly user: User;
  /**
   * Asks the server, before connecting again, whether `user` is still the one who is signed in and
   * can still do the same on the board. Rejects when there is no answer.
   */
  readonly checkAccess: () => Promise<Access>;
  /** Why the edits on this device cannot be sent, when that is the reason to open the board. */
  readonly refusal: Refusal | null;
  /** This person has just created it, so it gets the look that new boards have. */
  readonly isNew: boolean;
  /**
   * While it is true, the person has to know why their edits are not sent before anything else
   * replaces this board.
   */
  readonly onUnsentChange: (unsent: boolean) => void;
  /** The person gave up on edits that cannot be sent. */
  readonly onDiscard: () => void;
  /** The button that shares the board, for who can. */
  readonly share?: ReactNode;
}

/** The board, synchronized with everyone else on it. See docs/contracts/collaboration.md. */
export function CollaborativeBoard({
  boardId,
  title,
  role,
  user: { id, name, email },
  checkAccess,
  refusal,
  isNew,
  onUnsentChange,
  onDiscard,
  share,
}: CollaborativeBoardProps) {
  const [session, setSession] = useState<Session | null>(null);
  const check = useEffectEvent(checkAccess);
  const unsentChange = useEffectEvent(onUnsentChange);
  const currentTitle = useEffectEvent(() => title);
  const firstRefusal = useEffectEvent(() => refusal);
  const startsNew = useEffectEvent(() => isNew);

  // A new role starts over, because the server refused what a former editor did meanwhile.
  useEffect(() => {
    const opened = openSession({
      boardId,
      role,
      user: { id, name },
      title: () => currentTitle(),
      checkAccess: () => check(),
      refusal: firstRefusal(),
      isNew: startsNew(),
    });
    opened.unsent.subscribe((unsent) => unsentChange(unsent));
    setSession(opened);
    return () => {
      opened.close();
      setSession(null);
    };
  }, [boardId, role, id, name]);

  return (
    session && (
      <Board
        session={session}
        laserColor={personColor(id)}
        readOnly={!canEdit(role)}
        email={email}
        onDiscard={onDiscard}
        share={share}
      />
    )
  );
}

interface BoardProps {
  readonly session: Session;
  /** The one that the others see. */
  readonly laserColor: string;
  readonly readOnly: boolean;
  readonly email: string;
  readonly onDiscard: () => void;
  readonly share: ReactNode;
}

function Board({ session, laserColor, readOnly, email, onDiscard, share }: BoardProps) {
  const loaded = useStore(session.connection, (state) => state.loaded);
  const status = useStore(session.connection, (state) => state.status);
  const refused = useStore(session.connection, (state) => state.refusal !== null);
  // An empty board would look as if everything on it was lost.
  if (!loaded)
    return (
      <p role="status" className={styles.loading}>
        {refused
          ? 'This board could not be loaded.'
          : status === 'connecting'
            ? 'Loading the board…'
            : STATUS_LABELS[status]}
      </p>
    );
  return (
    <CanvasView
      document={session.document}
      laserColor={laserColor}
      readOnly={readOnly}
      share={share}
      notices={<UnsentNotice session={session} email={email} onDiscard={onDiscard} />}
    >
      {(engine, corner) => <Collaboration engine={engine} session={session} corner={corner} />}
    </CanvasView>
  );
}

interface CollaborationProps {
  engine: CanvasEngine;
  session: Session;
  corner: HTMLElement | null;
}

function Collaboration({ engine, session, corner }: CollaborationProps) {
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

  useEffect(() => session.watchTyping(engine), [engine, session]);

  return (
    <>
      <div ref={cursors} className={styles.cursors} aria-hidden="true" />
      {following && <FollowingBanner following={following} />}
      {corner &&
        createPortal(
          <div className={styles.panel}>
            <ConnectionStatus connection={connection} copy={session.copy} />
            {following && <PeopleList presence={presence} following={following} />}
          </div>,
          corner,
        )}
      <LeaveDialog engine={engine} session={session} />
    </>
  );
}
