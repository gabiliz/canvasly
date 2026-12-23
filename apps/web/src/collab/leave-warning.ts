import type { StoreApi } from 'zustand/vanilla';
import type { ConnectionState } from './provider.ts';

/**
 * Asks before closing or reloading the page while the server is missing some edits. For
 * navigations inside the app, see `LeaveDialog`.
 */
export function warnBeforeLeaving(connection: StoreApi<ConnectionState>): () => void {
  const warn = (event: Event) => event.preventDefault();
  // Only while needed: with a listener, some browsers do not keep the page for the back button.
  const update = ({ unsaved }: ConnectionState) => {
    if (unsaved) window.addEventListener('beforeunload', warn);
    else window.removeEventListener('beforeunload', warn);
  };
  const unsubscribe = connection.subscribe(update);
  return () => {
    unsubscribe();
    window.removeEventListener('beforeunload', warn);
  };
}
