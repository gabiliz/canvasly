import { Button } from '@gabiliz/forge-react/button';
import { useEffect } from 'react';
import { useStore } from 'zustand';
import { COPIED_MESSAGE, imageCopied, imageFailure } from './export.ts';
import styles from './export-notice.module.css';

/** In milliseconds. */
export const COPIED_DURATION = 4_000;

const dismiss = () => imageFailure.setState(null, true);
const forgetCopy = () => imageCopied.setState(false, true);

/**
 * Says why there is no image, or that it was copied, which a browser does not show. A download shows
 * itself. Screen readers hear about a copy from `Announcements`, which is always on the page.
 */
export function ImageNotice({ onDismiss }: { onDismiss: () => void }) {
  const failure = useStore(imageFailure);
  const copied = useStore(imageCopied);
  // It is about this board, and not about the next one that opens.
  useEffect(
    () => () => {
      dismiss();
      forgetCopy();
    },
    [],
  );
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(forgetCopy, COPIED_DURATION);
    return () => clearTimeout(timer);
  }, [copied]);
  if (copied) return <p className={styles.success}>{COPIED_MESSAGE}</p>;
  if (failure === null) return null;
  return (
    <div className={styles.notice}>
      <p role="alert">{failure}</p>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          dismiss();
          onDismiss();
        }}
      >
        Dismiss
      </Button>
    </div>
  );
}
