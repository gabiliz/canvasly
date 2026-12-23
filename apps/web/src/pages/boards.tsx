import { type Board, canEdit, type User } from '@canvasly/shared';
import { Stack, Text } from '@gabiliz/forge-react';
import { Button } from '@gabiliz/forge-react/button';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { Link, useNavigate } from 'react-router';
import { createBoard, logout, renameBoard } from '../api/endpoints.ts';
import { boardsQuery, changeUser } from '../api/queries.ts';
import { DeleteBoardDialog, TitleDialog } from './board-dialogs.tsx';
import { ErrorMessage } from './form.tsx';
import { Loading, PageHeading, useFocusAfterRemoval } from './page.tsx';
import styles from './pages.module.css';
import { ROLE_LABELS } from './roles.ts';

const DATE = new Intl.DateTimeFormat('en', { dateStyle: 'medium' });

export function BoardsPage({ user }: { user: User }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const heading = useRef<HTMLHeadingElement>(null);
  const { data: boards, error, refetch } = useQuery(boardsQuery);
  const signOut = useMutation({
    mutationFn: async () => {
      await logout();
      await changeUser(client, null);
    },
  });
  useFocusAfterRemoval(boards?.length ?? 0, heading);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <span className={styles.brand}>Canvasly</span>
        <Text size="sm" tone="muted" className={styles.userName}>
          {user.name}
        </Text>
        <Button
          variant="ghost"
          size="sm"
          aria-disabled={signOut.isPending}
          onClick={() => !signOut.isPending && signOut.mutate()}
        >
          Sign out
        </Button>
      </header>
      <main>
        <ErrorMessage error={signOut.error} />
        <Stack direction="row" justify="between" align="center" wrap>
          <PageHeading ref={heading}>Your boards</PageHeading>
          <TitleDialog
            trigger="New board"
            heading="New board"
            action="Create"
            save={async (input) => {
              const { id } = await createBoard(input);
              navigate(`/boards/${id}`);
            }}
          />
        </Stack>
        {boards ? (
          <BoardList boards={boards} />
        ) : error ? (
          <Stack gap={3} align="start" className={styles.section}>
            <ErrorMessage error={error} />
            <Button
              variant="outline"
              onClick={() => {
                // This button is about to disappear.
                heading.current?.focus();
                void refetch();
              }}
            >
              Try again
            </Button>
          </Stack>
        ) : (
          <Loading>Loading your boards…</Loading>
        )}
      </main>
    </div>
  );
}

function BoardList({ boards }: { boards: Board[] }) {
  if (boards.length === 0)
    return (
      <Text as="p" tone="muted" className={styles.empty}>
        No boards yet. Create one to start drawing. The boards that other people share with you also
        show up here.
      </Text>
    );
  return (
    <ul className={styles.list}>
      {boards.map((board) => (
        <BoardItem key={board.id} board={board} />
      ))}
    </ul>
  );
}

function BoardItem({ board: { id, title, role, updatedAt } }: { board: Board }) {
  const client = useQueryClient();
  return (
    <li className={styles.item}>
      <div className={styles.itemText}>
        <Link to={`/boards/${id}`} className={styles.itemTitle}>
          {title}
        </Link>
        <Text as="p" size="sm" tone="muted">
          {ROLE_LABELS[role]} · Updated{' '}
          <time dateTime={updatedAt}>{DATE.format(new Date(updatedAt))}</time>
        </Text>
      </div>
      <Stack direction="row" gap={1}>
        {canEdit(role) && (
          <TitleDialog
            trigger="Rename"
            variant="ghost"
            heading="Rename board"
            action="Save"
            title={title}
            save={async (input) => {
              try {
                await renameBoard(id, input);
              } finally {
                // Also after an error, which can mean that the board is gone or the role changed.
                void client.invalidateQueries(boardsQuery);
              }
            }}
          />
        )}
        {role === 'owner' && <DeleteBoardDialog id={id} title={title} />}
      </Stack>
    </li>
  );
}
