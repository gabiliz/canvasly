import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import styles from './collaboration.module.css';
import type { Provider, ConnectionStatus as Status } from './provider.ts';

/** Most interruptions are over sooner, and nobody needs to hear about them. */
const ANNOUNCE_DELAY = 2_000;

export const STATUS_LABELS: Record<Status, string> = {
  connecting: 'Connecting…',
  connected: 'Connected',
  reconnecting: 'Reconnecting…',
  offline: 'Offline',
  closed: 'Disconnected',
};

export function ConnectionStatus({ connection }: { connection: Provider['store'] }) {
  const status = useStore(connection, (state) => state.status);
  const waiting = useStore(
    connection,
    (state) => state.unsaved && (state.status === 'offline' || state.status === 'reconnecting'),
  );
  const [announced, setAnnounced] = useState('');
  const label = STATUS_LABELS[status];

  useEffect(() => {
    // Being connected is only news after hearing about a problem.
    if (status === 'connected' && announced === '') return;
    const timer = setTimeout(() => setAnnounced(label), ANNOUNCE_DELAY);
    return () => clearTimeout(timer);
  }, [status, label, announced]);

  return (
    <div className={styles.status} data-status={status}>
      <p>{label}</p>
      {waiting && <p>Changes will be sent later</p>}
      <p role="status" className="visually-hidden">
        {announced}
      </p>
    </div>
  );
}
