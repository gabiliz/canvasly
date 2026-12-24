import type { StoreApi } from 'zustand/vanilla';

/**
 * Asks before closing or reloading the page while some edits would be lost. For navigations
 * inside the app, see `LeaveDialog`.
 */
export function warnBeforeLeaving(unsent: StoreApi<boolean>): () => void {
  const warn = (event: Event) => event.preventDefault();
  // Only while needed: with a listener, some browsers do not keep the page for the back button.
  const update = (isUnsent: boolean) => {
    if (isUnsent) window.addEventListener('beforeunload', warn);
    else window.removeEventListener('beforeunload', warn);
  };
  const unsubscribe = unsent.subscribe(update);
  return () => {
    unsubscribe();
    window.removeEventListener('beforeunload', warn);
  };
}
