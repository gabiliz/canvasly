import { Stack, Text } from '@gabiliz/forge-react';
import { Button } from '@gabiliz/forge-react/button';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { meQuery } from '../api/queries.ts';
import { BoardsPage } from './boards.tsx';
import { LoadFailedPage, Loading, MessagePage } from './page.tsx';

export function HomePage() {
  const { data: user, error, refetch } = useQuery(meQuery);
  if (user) return <BoardsPage user={user} />;
  if (user === null) return <Introduction />;
  if (error)
    return <LoadFailedPage heading="Could not load your boards" error={error} onRetry={refetch} />;
  return <Loading />;
}

function Introduction() {
  return (
    <MessagePage heading="Canvasly">
      <Text as="p" size="lg" tone="muted">
        A whiteboard to draw on together. Sketch shapes, notes and arrows, and see what everyone
        else is doing as it happens.
      </Text>
      <Stack direction="row" gap={2} wrap>
        <Button asChild>
          <Link to="/register">Create an account</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/login">Sign in</Link>
        </Button>
        <Button asChild variant="ghost">
          <Link to="/demo">Try the demo</Link>
        </Button>
      </Stack>
    </MessagePage>
  );
}
