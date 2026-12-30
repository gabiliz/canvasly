import { useQuery } from '@tanstack/react-query';
import { meQuery } from '../api/queries.ts';
import { BoardsPage } from './boards.tsx';
import { LoadFailedPage, Loading } from './page.tsx';
import { StartPage } from './start/start-page.tsx';

export function HomePage() {
  const { data: user, error, refetch } = useQuery(meQuery);
  if (user) return <BoardsPage user={user} />;
  if (user === null) return <StartPage />;
  if (error)
    return <LoadFailedPage heading="Could not load your boards" error={error} onRetry={refetch} />;
  return <Loading />;
}
