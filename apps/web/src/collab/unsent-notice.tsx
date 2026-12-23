import { Button } from '@gabiliz/forge-react/button';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useStore } from 'zustand';
import styles from './collaboration.module.css';
import type { Refusal } from './provider.ts';
import type { Session } from './session.ts';

interface UnsentNoticeProps {
  readonly session: Session;
  /** Of the person who made the edits. */
  readonly email: string;
  readonly onDiscard: () => void;
}

/** Why the last edits are only in this tab, and what can be done about it. */
export function UnsentNotice({ session, email, onDiscard }: UnsentNoticeProps) {
  const refusal = useStore(session.connection, (state) => state.refusal);
  const unsent = useStore(session.unsent);
  if (!refusal || !unsent) return null;

  // In a new tab, because the edits exist only in this one.
  const newTab = (to: string, label: string) => (
    <Button asChild size="sm">
      <Link to={to} target="_blank">
        {label}
      </Link>
    </Button>
  );
  const discard = (
    <Button variant="outline" size="sm" onClick={onDiscard}>
      Discard my last changes
    </Button>
  );
  const content: Record<Refusal, { text: string; action: ReactNode }> = {
    signedOut: {
      text: `Your session ended, and your last changes may not have been sent. Sign in again as ${email}, and then come back to this tab to send them.`,
      action: newTab('/login', 'Sign in in a new tab'),
    },
    otherAccount: {
      text: `Another account is signed in now, so your last changes are waiting. Sign out there, sign in again as ${email}, and then come back to this tab to send them.`,
      action: newTab('/', 'Open Canvasly in a new tab'),
    },
    noAccess: {
      text: 'This board was deleted, or you no longer have access to it. Your last changes may not have been sent, and it is too late to send them. You can still copy them from here.',
      action: discard,
    },
    viewOnly: {
      text: 'You can only view this board now. Your last changes may not have been sent, and it is too late to send them. You can still copy them from here.',
      action: discard,
    },
  };
  const { text, action } = content[refusal];
  return (
    <div className={styles.notice}>
      <p role="alert">{text}</p>
      {action}
    </div>
  );
}
