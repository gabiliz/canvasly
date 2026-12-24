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
  tooBig: 'Changes not sent',
  closed: 'Disconnected',
};

const EXPLANATIONS: Partial<Record<Status, string>> = {
  offline: 'Changes will be sent later',
  reconnecting: 'Changes will be sent later',
  tooBig:
    'Your last changes are too big to send, so nobody else can see them. They are lost if you leave or reload this page.',
};

export function ConnectionStatus({ connection }: { connection: Provider['store'] }) {
  const status = useStore(connection, (state) => state.status);
  const unsaved = useStore(connection, (state) => state.unsaved);
  const [announced, setAnnounced] = useState('');
  // `UnsentNotice` explains it, and waiting is not enough to send the edits.
  const refused = useStore(connection, (state) => state.refusal !== null);
  const label = refused ? 'Not connected' : STATUS_LABELS[status];
  const explanation = unsaved && !refused && EXPLANATIONS[status];
  // Being without a connection is common, and its label says enough.
  const news = status === 'tooBig' ? `${label}. ${explanation}` : label;

  useEffect(() => {
    // Being connected is only news after hearing about a problem.
    if (status === 'connected' && announced === '') return;
    const timer = setTimeout(() => setAnnounced(news), ANNOUNCE_DELAY);
    return () => clearTimeout(timer);
  }, [status, news, announced]);

  return (
    <div className={styles.status} data-status={status}>
      <p>{label}</p>
      {explanation && <p>{explanation}</p>}
      <p role="status" className="visually-hidden">
        {announced}
      </p>
    </div>
  );
}
