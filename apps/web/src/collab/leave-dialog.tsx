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
import type { Provider } from './provider.ts';

/**
 * Asks before going to another page of the app while the server is missing some edits. For closing
 * the tab, see `warnBeforeLeaving`.
 */
export function LeaveDialog({ connection }: { connection: Provider['store'] }) {
  const unsaved = useStore(connection, (state) => state.unsaved);
  // Read when it is needed, because an edit can be newer than the last render.
  const blocker = useBlocker(() => connection.getState().unsaved);

  useEffect(() => {
    // The edits arrived while the person was deciding, or right after a quick click.
    if (blocker.state === 'blocked' && !unsaved) blocker.proceed();
  }, [blocker, unsaved]);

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
