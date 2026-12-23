import { Stack } from '@gabiliz/forge-react';
import { Button } from '@gabiliz/forge-react/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@gabiliz/forge-react/dialog';
import { useEffect } from 'react';
import { useBlocker } from 'react-router';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand/vanilla';

/**
 * Asks before going to another page of the app while the server is missing some edits. For closing
 * the tab, see `warnBeforeLeaving`.
 */
export function LeaveDialog({ unsent }: { unsent: StoreApi<boolean> }) {
  const isUnsent = useStore(unsent);
  // Read when it is needed, because an edit can be newer than the last render.
  const blocker = useBlocker(() => unsent.getState());

  useEffect(() => {
    // The edits arrived while the person was deciding, or right after a quick click.
    if (blocker.state === 'blocked' && !isUnsent) blocker.proceed();
  }, [blocker, isUnsent]);

  return (
    <Dialog open={blocker.state === 'blocked'} onOpenChange={() => blocker.reset?.()}>
      <DialogContent>
        <DialogTitle>Leave without saving?</DialogTitle>
        <DialogDescription>
          Your last changes have not been sent yet. If you leave this board now, they are lost.
        </DialogDescription>
        <Stack direction="row" justify="end" gap={2}>
          <DialogClose>Stay on the board</DialogClose>
          <Button onClick={() => blocker.proceed?.()}>Leave anyway</Button>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
