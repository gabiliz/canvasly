import type { User } from '@canvasly/shared';
import { MutationCache, QueryCache, QueryClient, queryOptions } from '@tanstack/react-query';
import { hasCode } from './client.ts';
import { getBoard, getBoards, getMe, getMembers } from './endpoints.ts';

/** The signed-in user, or `null`. */
export const meQuery = queryOptions({
  queryKey: ['me'],
  queryFn: async ({ signal }): Promise<User | null> => {
    try {
      return await getMe(signal);
    } catch (error) {
      if (hasCode(error, 'unauthenticated')) return null;
      throw error;
    }
  },
  staleTime: 30_000,
});

export const boardsQuery = queryOptions({
  queryKey: ['boards'],
  queryFn: ({ signal }) => getBoards(signal),
});

export const boardQuery = (id: string) =>
  queryOptions({ queryKey: ['boards', id], queryFn: ({ signal }) => getBoard(id, signal) });

export const membersQuery = (id: string) =>
  queryOptions({
    queryKey: ['boards', id, 'members'],
    queryFn: ({ signal }) => getMembers(id, signal),
  });

const MAX_RETRIES = 2;

export function createQueryClient(): QueryClient {
  const onError = (error: Error) => {
    if (hasCode(error, 'unauthenticated')) void changeUser(client, null);
  };
  const client = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: {
        // Without a connection, say so instead of waiting for one.
        networkMode: 'always',
        // Any other error is the API's answer, and it would be the same again.
        retry: (count, error) =>
          count < MAX_RETRIES && (hasCode(error, 'unreachable') || hasCode(error, 'unexpected')),
      },
      // A finished mutation remembers what was sent, passwords included.
      mutations: { networkMode: 'always', gcTime: 0 },
    },
  });
  return client;
}

/** Asks the server who is signed in now, which another tab can have changed. */
export async function reloadUser(client: QueryClient): Promise<User | null> {
  const before = client.getQueryData(meQuery.queryKey);
  const user = await client.fetchQuery({ ...meQuery, staleTime: 0, retry: false });
  if (user?.id !== before?.id) await changeUser(client, user);
  return user;
}

/** Someone signed in or out, so nothing that was loaded before may stay. */
export async function changeUser(client: QueryClient, user: User | null): Promise<void> {
  // Otherwise an answer on its way could bring the previous user back.
  await client.cancelQueries();
  client.setQueryData(meQuery.queryKey, user);
  client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== meQuery.queryKey[0] });
}
