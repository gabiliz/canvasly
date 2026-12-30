import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import styles from './collaboration.module.css';
import type { ConnectionStatus as Status } from './provider.ts';
import type { Session } from './session.ts';

/** Most interruptions are over sooner, and nobody needs to hear about them. */
const ANNOUNCE_DELAY = 2_000;

export const STATUS_LABELS: Record<Status, string> = {
  connecting: 'Connecting…',
  connected: 'Connected',
  reconnecting: 'Reconnecting…',
  offline: 'Offline',
  tooBig: 'Changes not sent',
  closed: 'Disconnected',
};

const SENT_LATER = 'Changes will be sent later';
const KEPT = 'Changes are saved on this device, and sent once it is online with this board open.';

export function ConnectionStatus({ connection, copy }: Pick<Session, 'connection' | 'copy'>) {
  const status = useStore(connection, (state) => state.status);
  const unsaved = useStore(connection, (state) => state.unsaved);
  const [announced, setAnnounced] = useState('');
  const kept = useStore(copy, (state) => state.keeps);
  // `UnsentNotice` explains this and `tooBig`, because waiting is not enough to send the edits.
  const refused = useStore(connection, (state) => state.refusal !== null);
  const label = refused ? 'Not connected' : STATUS_LABELS[status];
  const waiting = unsaved && !refused && (status === 'offline' || status === 'reconnecting');

  useEffect(() => {
    // Being connected is only news after hearing about a problem.
    if (status === 'connected' && announced === '') return;
    const timer = setTimeout(() => setAnnounced(label), ANNOUNCE_DELAY);
    return () => clearTimeout(timer);
  }, [status, label, announced]);

  return (
    <div className={styles.status} data-status={status} data-waiting={waiting || undefined}>
      <p>{label}</p>
      {waiting && <p>{kept ? KEPT : SENT_LATER}</p>}
      <p role="status" className="visually-hidden">
        {announced}
      </p>
    </div>
  );
}
