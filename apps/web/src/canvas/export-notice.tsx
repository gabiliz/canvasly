import { Button } from '@gabiliz/forge-react/button';
import { useEffect } from 'react';
import { useStore } from 'zustand';
import { exportFailure } from './export.ts';
import styles from './export-notice.module.css';

const dismiss = () => exportFailure.setState(null, true);

/** Says why there is no file. When there is one, the browser shows the download itself. */
export function ExportNotice({ onDismiss }: { onDismiss: () => void }) {
  const failure = useStore(exportFailure);
  // It is about this board, and not about the next one that opens.
  useEffect(() => dismiss, []);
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
