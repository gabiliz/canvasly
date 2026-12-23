import { Stack } from '@gabiliz/forge-react';
import { Button } from '@gabiliz/forge-react/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@gabiliz/forge-react/dialog';
import { useEffect, useState } from 'react';
import { useBlocker } from 'react-router';
import { useStore } from 'zustand';
import type { CanvasEngine } from '../canvas/engine.ts';
import type { Session } from './session.ts';

/** With a connection, the last edits normally arrive sooner, and there is nothing to ask. */
const SENDING_TIME = 1_000;

/**
 * Asks before going to another page of the app when that would lose edits. For closing the tab, see
 * `warnBeforeLeaving`.
 */
export function LeaveDialog({
  engine,
  session: { connection, unsent },
}: {
  engine: CanvasEngine;
  session: Session;
}) {
  const isUnsent = useStore(unsent);
  const connected = useStore(connection, (state) => state.status === 'connected');
  const [waited, setWaited] = useState(false);
  const blocker = useBlocker(() => {
    // The Back button does not take the focus from the editor, which is what normally closes it.
    engine.finishEditing();
    // Read when it is needed, because an edit can be newer than the last render.
    return unsent.getState();
  });
  const blocked = blocker.state === 'blocked';

  useEffect(() => {
    // The edits arrived, also while the person was deciding.
    if (blocker.state === 'blocked' && !isUnsent) blocker.proceed();
  }, [blocker, isUnsent]);

  useEffect(() => {
    if (!blocked) return;
    const timer = setTimeout(() => setWaited(true), SENDING_TIME);
    return () => {
      clearTimeout(timer);
      setWaited(false);
    };
  }, [blocked]);

  return (
    <Dialog
      open={blocked && isUnsent && (waited || !connected)}
      onOpenChange={() => blocker.reset?.()}
    >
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
