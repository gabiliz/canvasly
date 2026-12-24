import { type Board, canEdit, type User } from '@canvasly/shared';
import { Text } from '@gabiliz/forge-react';
import { Button } from '@gabiliz/forge-react/button';
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router';
import { hasCode } from '../api/client.ts';
import { boardQuery, meQuery, reloadUser } from '../api/queries.ts';
import { CollaborativeBoard } from '../collab/collaborative-board.tsx';
import type { Access } from '../collab/provider.ts';
import { BoardBar } from './board-bar.tsx';
import { LoadFailedPage, Loading, MessagePage } from './page.tsx';
import { loginPath } from './return-path.ts';
import { ShareDialog } from './share-dialog.tsx';

export function BoardPage() {
  const { id = '' } = useParams();
  return <BoardById key={id} id={id} />;
}

interface Opened {
  readonly user: User;
  readonly board: Board;
}

function BoardById({ id }: { id: string }) {
  const location = useLocation();
  const { data: user, ...me } = useQuery(meQuery);
  const { data: board, ...loaded } = useQuery({ ...boardQuery(id), enabled: Boolean(user) });
  /**
   * What is open while it has unsent edits. They exist only in the board on screen, so whatever the
   * server says about the user or the board has to wait until they are sent or given up.
   */
  const [kept, setKept] = useState<Opened | null>(null);
  const [discards, setDiscards] = useState(0);

  // An error can come with data, which is then from when there was access.
  const hasAccess = !hasCode(loaded.error, 'not_found');
  const opened = kept ?? (user && board && hasAccess ? { user, board } : null);
  if (opened)
    return (
      <OpenBoard
        key={discards}
        {...opened}
        onUnsentChange={(unsent) => setKept(unsent ? opened : null)}
        onDiscard={() => {
          setKept(null);
          setDiscards((count) => count + 1);
        }}
      />
    );
  if (user === null) return <Navigate to={loginPath(location)} replace />;
  if (!user && me.error)
    return (
      <LoadFailedPage heading="Could not load this page" error={me.error} onRetry={me.refetch} />
    );
  if (!hasAccess) return <BoardNotFound />;
  if (loaded.error)
    return (
      <LoadFailedPage
        heading="Could not load this board"
        error={loaded.error}
        onRetry={loaded.refetch}
      />
    );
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

interface OpenBoardProps extends Opened {
  readonly onUnsentChange: (unsent: boolean) => void;
  readonly onDiscard: () => void;
}

function OpenBoard({ user, board, onUnsentChange, onDiscard }: OpenBoardProps) {
  const client = useQueryClient();
  const { id, title, role } = board;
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
          checkAccess={() => checkAccess(client, { user, board })}
          onUnsentChange={onUnsentChange}
          onDiscard={onDiscard}
        />
      </main>
    </>
  );
}

/** Also updates what the page knows. Without unsent edits, that is what replaces the board. */
async function checkAccess(client: QueryClient, { user, board }: Opened): Promise<Access> {
  const current = await reloadUser(client);
  if (!current) return 'signedOut';
  if (current.id !== user.id) return 'otherAccount';
  try {
    const { role } = await client.fetchQuery({
      ...boardQuery(board.id),
      staleTime: 0,
      retry: false,
    });
    return canEdit(board.role) && !canEdit(role) ? 'viewOnly' : 'granted';
  } catch (error) {
    if (hasCode(error, 'not_found')) return 'noAccess';
    throw error;
  }
}
