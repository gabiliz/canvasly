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

/** The last edits normally arrive or get to the disk sooner, and there is nothing to ask. */
const SENDING_TIME = 1_000;

/**
 * Asks before going to another page of the app when that would lose edits. For closing the tab, see
 * `warnBeforeLeaving`.
 */
export function LeaveDialog({
  engine,
  session: { connection, unsent, atRisk, copy },
}: {
  engine: CanvasEngine;
  session: Session;
}) {
  const isUnsent = useStore(unsent);
  const isAtRisk = useStore(atRisk);
  const writing = useStore(copy, (state) => state.keeps);
  const connected = useStore(connection, (state) => state.status === 'connected');
  const [waited, setWaited] = useState(false);
  const blocker = useBlocker(() => {
    // The Back button does not take the focus from the editor, which is what normally closes it.
    engine.finishEditing();
    // Nor does it release an arrow key that is moving something.
    engine.finishNudge();
    // Read when it is needed, because an edit can be newer than the last render. With a
    // connection, wait also for the edits that are on disk, so that others get them now.
    const { status } = connection.getState();
    return atRisk.getState() || (unsent.getState() && status === 'connected');
  });
  const hasToWait = isAtRisk || (isUnsent && connected && !waited);
  const blocked = blocker.state === 'blocked';

  useEffect(() => {
    // The edits arrived or are on disk, also while the person was deciding.
    if (blocker.state === 'blocked' && !hasToWait) blocker.proceed();
  }, [blocker, hasToWait]);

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
      open={blocked && isAtRisk && (waited || !(connected || writing))}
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
