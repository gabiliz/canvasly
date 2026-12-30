import { type Board, canEdit, type User } from '@canvasly/shared';
import { Text } from '@gabiliz/forge-react';
import { Button } from '@gabiliz/forge-react/button';
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router';
import { hasCode } from '../api/client.ts';
import { boardQuery, meQuery, reloadUser } from '../api/queries.ts';
import { CollaborativeBoard } from '../collab/collaborative-board.tsx';
import { deleteCopy, findUnsent } from '../collab/copies.ts';
import { getDisk, type StoredBoard } from '../collab/disk.ts';
import type { Access, Refusal } from '../collab/provider.ts';
import { BoardBar } from './board-bar.tsx';
import { LoadFailedPage, Loading, MessagePage } from './page.tsx';
import { loginPath } from './return-path.ts';
import { ShareDialog } from './share-dialog.tsx';

/** What the page that created a board says when it opens it. */
export interface BoardPageState {
  readonly created: true;
}

export function BoardPage() {
  const { id = '' } = useParams();
  return <BoardById key={id} id={id} />;
}

interface Opened {
  readonly user: User;
  readonly board: Pick<Board, 'id' | 'title' | 'role'>;
  /** Why the edits on this device cannot be sent, when only they are left to show. */
  readonly refusal: Refusal | null;
}

function BoardById({ id }: { id: string }) {
  const location = useLocation();
  const isNew = useJustCreated();
  const { data: user, ...me } = useQuery(meQuery);
  const { data: board, ...loaded } = useQuery({ ...boardQuery(id), enabled: Boolean(user) });
  /**
   * What is open while it has unsent edits. They can exist only in the board on screen, so whatever
   * the server says about the user or the board has to wait until they are sent or given up.
   */
  const [kept, setKept] = useState<Opened | null>(null);
  const [discards, setDiscards] = useState(0);

  // An error can come with data, which is then from when there was access.
  const hasAccess = !hasCode(loaded.error, 'not_found');
  const refusal = !hasAccess ? 'noAccess' : board && !canEdit(board.role) ? 'viewOnly' : null;
  const unsent = useUnsentCopy(user?.id, id, kept ? null : refusal);
  const opened = kept ?? choose();
  function choose(): Opened | null {
    if (!user || unsent === 'checking') return null;
    if (unsent) return { user, board: { id, ...unsent }, refusal };
    return board && hasAccess ? { user, board, refusal: null } : null;
  }
  if (opened)
    return (
      <OpenBoard
        key={discards}
        {...opened}
        isNew={isNew}
        onUnsentChange={(unsent) => setKept(unsent ? opened : null)}
        onDiscard={async () => {
          await deleteCopy({ userId: opened.user.id, boardId: opened.board.id });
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
  if (unsent === 'checking') return <Loading>Loading the board…</Loading>;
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

/**
 * Whether this is the first time that the board opens, by who created it. The browser keeps the state
 * of a page when it loads again or comes back, so it is taken away at once.
 */
function useJustCreated(): boolean {
  const { state, pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const created = (state as Partial<BoardPageState> | null)?.created === true;
  const [isNew] = useState(created);
  useEffect(() => {
    if (created) void navigate({ pathname, search, hash }, { replace: true, state: null });
  }, [created, navigate, pathname, search, hash]);
  return isNew;
}

/**
 * Looks for edits on this device that this user can no longer send. When there are none, deletes the
 * copy of a board that is gone.
 */
function useUnsentCopy(userId: string | undefined, boardId: string, refusal: Refusal | null) {
  const [found, setFound] = useState<StoredBoard | 'checking' | null>('checking');
  const needed = userId !== undefined && refusal !== null && getDisk() !== null;
  useEffect(() => {
    if (!needed) return;
    let current = true;
    const id = { userId, boardId };
    void (async () => {
      const copy = await findUnsent(id);
      // One that was never an editor's has nothing to send.
      const unsent = copy && canEdit(copy.role) ? copy : null;
      if (!unsent && refusal === 'noAccess') await deleteCopy(id);
      if (current) setFound(unsent);
    })();
    return () => {
      current = false;
      setFound('checking');
    };
  }, [needed, userId, boardId, refusal]);
  return needed ? found : null;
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
  readonly isNew: boolean;
  readonly onUnsentChange: (unsent: boolean) => void;
  readonly onDiscard: () => void;
}

function OpenBoard({ user, board, refusal, isNew, onUnsentChange, onDiscard }: OpenBoardProps) {
  const client = useQueryClient();
  const { id, title, role } = board;
  return (
    <>
      <BoardBar title={title} back="Back to your boards" />
      <main>
        <CollaborativeBoard
          boardId={id}
          title={title}
          role={role}
          user={user}
          checkAccess={() => checkAccess(client, user, board)}
          refusal={refusal}
          isNew={isNew}
          onUnsentChange={onUnsentChange}
          onDiscard={onDiscard}
          share={role === 'owner' && <ShareDialog boardId={id} />}
        />
      </main>
    </>
  );
}

/** Also updates what the page knows. Without unsent edits, that is what replaces the board. */
async function checkAccess(
  client: QueryClient,
  user: User,
  board: Opened['board'],
): Promise<Access> {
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
