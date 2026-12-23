import type { Board } from '@canvasly/shared';
import { Text } from '@gabiliz/forge-react';
import { Button } from '@gabiliz/forge-react/button';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { hasCode, refreshSession } from '../api/client.ts';
import { boardQuery, changeUser } from '../api/queries.ts';
import { CollaborativeBoard } from '../collab/collaborative-board.tsx';
import { BoardBar } from './board-bar.tsx';
import { LoadFailedPage, Loading, MessagePage } from './page.tsx';
import { useUser } from './session.tsx';
import { ShareDialog } from './share-dialog.tsx';

export function BoardPage() {
  const { id = '' } = useParams();
  const { data: board, error, refetch } = useQuery(boardQuery(id));
  // Before the data, which stays after an error and may be from when there was access.
  if (hasCode(error, 'not_found')) return <BoardNotFound />;
  if (board) return <OpenBoard key={id} board={board} />;
  if (error)
    return <LoadFailedPage heading="Could not load this board" error={error} onRetry={refetch} />;
  return <Loading>Loading the board…</Loading>;
}

function BoardNotFound() {
  return (
    <MessagePage heading="Board not found">
      <Text as="p" tone="muted">
        This board does not exist, or you do not have access to it. The owner can share it with you.
      </Text>
      <Button asChild>
        <Link to="/">Go to your boards</Link>
      </Button>
    </MessagePage>
  );
}

function OpenBoard({ board: { id, title, role } }: { board: Board }) {
  const user = useUser();
  const client = useQueryClient();
  return (
    <>
      <BoardBar title={title} back="Back to your boards">
        {role === 'owner' && <ShareDialog boardId={id} />}
      </BoardBar>
      <main>
        <CollaborativeBoard
          boardId={id}
          role={role}
          user={user}
          refreshSession={async () => {
            const signedIn = await refreshSession();
            if (!signedIn) await changeUser(client, null);
            return signedIn;
          }}
          // Only loads the data again: with the same role, the board stays and connects by itself, and
          // it waits longer each time, so a server that keeps closing does not become a loop.
          onAccessChanged={() => void client.invalidateQueries({ ...boardQuery(id), exact: true })}
        />
      </main>
    </>
  );
}
