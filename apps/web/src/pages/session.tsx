import type { User } from '@canvasly/shared';
import { useQuery } from '@tanstack/react-query';
import { Navigate, Outlet, useLocation, useOutletContext } from 'react-router';
import { meQuery } from '../api/queries.ts';
import { LoadFailedPage, Loading } from './page.tsx';
import { loginPath, returnPath } from './return-path.ts';

/** Around the pages that need a user, who gets them with `useUser`. */
export function SignedIn() {
  const location = useLocation();
  const { data: user, error, refetch } = useQuery(meQuery);
  if (user) return <Outlet context={user} />;
  if (user === null) return <Navigate to={loginPath(location)} replace />;
  if (error)
    return <LoadFailedPage heading="Could not load this page" error={error} onRetry={refetch} />;
  return <Loading />;
}

export const useUser = () => useOutletContext<User>();

/** Around the sign-in pages. Also what takes people back once they are signed in. */
export function SignedOut() {
  const { search } = useLocation();
  const { data: user, isPending } = useQuery(meQuery);
  if (user) return <Navigate to={returnPath(search)} replace />;
  // After an error the form is still worth a try.
  return isPending ? <Loading /> : <Outlet />;
}
