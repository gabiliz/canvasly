import { Button } from '@gabiliz/forge-react/button';
import { useEffect } from 'react';
import { useStore } from 'zustand';
import { boardNotice, boardOpened, COPIED_MESSAGE, imageCopied } from './export.ts';
import styles from './export-notice.module.css';

/** In milliseconds. */
export const COPIED_DURATION = 4_000;

const dismiss = () => boardNotice.setState(null, true);
const forgetCopy = () => imageCopied.setState(false, true);

/**
 * Says why there is no file or image, what was left out of an opened file, that a saved one is too
 * large to open again, or that an image was copied, which a browser does not show. A download shows
 * itself. Screen readers hear about a copy from `Announcements`, which is always on the page.
 */
export function BoardNotice({ onDismiss }: { onDismiss: () => void }) {
  const failure = useStore(boardNotice);
  const copied = useStore(imageCopied);
  // It is about this board, and not about the next one that opens.
  useEffect(
    () => () => {
      dismiss();
      forgetCopy();
      boardOpened.setState(null, true);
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
