import { useQuery } from '@tanstack/react-query';
import { Navigate, Outlet, useLocation } from 'react-router';
import { meQuery } from '../api/queries.ts';
import { Loading } from './page.tsx';
import { returnPath } from './return-path.ts';

/** Around the sign-in pages. Also what takes people back once they are signed in. */
export function SignedOut() {
  const { search } = useLocation();
  const { data: user, isPending } = useQuery(meQuery);
  if (user) return <Navigate to={returnPath(search)} replace />;
  // After an error the form is still worth a try.
  return isPending ? <Loading /> : <Outlet />;
}
