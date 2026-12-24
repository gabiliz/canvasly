import { Button } from '@gabiliz/forge-react/button';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useStore } from 'zustand';
import styles from './collaboration.module.css';
import type { Refusal } from './provider.ts';
import type { Session } from './session.ts';

const SENT_WHEN_OPENED =
  'They are saved on this device, so you can also close this tab. They are sent when you open this board here again.';
const KEPT_UNTIL_DISCARDED = 'They stay on this device until you discard them.';

interface UnsentNoticeProps {
  readonly session: Session;
  /** Of the person who made the edits. */
  readonly email: string;
  readonly onDiscard: () => void;
}

/** Why the last edits cannot be sent, and what can be done about it. */
export function UnsentNotice({ session, email, onDiscard }: UnsentNoticeProps) {
  const refusal = useStore(session.connection, (state) => state.refusal);
  const tooBig = useStore(session.connection, (state) => state.status === 'tooBig');
  const unsent = useStore(session.unsent);
  const kept = useStore(session.copy, (state) => state.keeps);
  const reason = tooBig ? 'tooBig' : refusal;
  if (!reason || !unsent) return null;

  // In a new tab, because the edits may exist only in this one.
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
  const content: Record<Refusal | 'tooBig', { text: string; kept: string; action: ReactNode }> = {
    signedOut: {
      text: `Your session ended, and your last changes may not have been sent. Sign in again as ${email}, and then come back to this tab to send them.`,
      kept: SENT_WHEN_OPENED,
      action: newTab('/login', 'Sign in in a new tab'),
    },
    otherAccount: {
      text: `Another account is signed in now, so your last changes are waiting. Sign out there, sign in again as ${email}, and then come back to this tab to send them.`,
      kept: SENT_WHEN_OPENED,
      action: newTab('/', 'Open Canvasly in a new tab'),
    },
    tooBig: {
      text: `Your last changes are too big to send, so nobody else can see them.${kept ? '' : ' They are lost if you leave or reload this page.'}`,
      kept: KEPT_UNTIL_DISCARDED,
      action: discard,
    },
    noAccess: {
      text: 'This board was deleted, or you no longer have access to it. Your last changes may not have been sent, and it is too late to send them. You can still copy them from here.',
      kept: KEPT_UNTIL_DISCARDED,
      action: discard,
    },
    viewOnly: {
      text: 'You can only view this board now. Your last changes may not have been sent, and it is too late to send them. You can still copy them from here.',
      kept: KEPT_UNTIL_DISCARDED,
      action: discard,
    },
  };
  const { text, action, ...more } = content[reason];
  return (
    <div className={styles.notice}>
      <p role="alert">{text}</p>
      {kept && <p>{more.kept}</p>}
      {action}
    </div>
  );
}
