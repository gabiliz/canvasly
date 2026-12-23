import { QueryClientProvider } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { DataRouter, RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { createQueryClient } from './api/queries.ts';
import { HomePage } from './pages/home.tsx';
import { LastHeading, Loading } from './pages/page.tsx';
import { CrashPage, Root, UnknownPage } from './pages/root.tsx';
import { SignedIn, SignedOut } from './pages/session.tsx';
import { LoginPage, RegisterPage } from './pages/sign-in.tsx';

export const routes: RouteObject[] = [
  {
    Component: Root,
    ErrorBoundary: CrashPage,
    HydrateFallback: () => <Loading />,
    children: [
      { path: '/', Component: HomePage },
      {
        Component: SignedOut,
        children: [
          { path: '/login', Component: LoginPage },
          { path: '/register', Component: RegisterPage },
        ],
      },
      {
        Component: SignedIn,
        children: [
          {
            path: '/boards/:id',
            // These two bring the canvas, which nobody needs to sign in.
            lazy: async () => ({ Component: (await import('./pages/board.tsx')).BoardPage }),
          },
        ],
      },
      {
        path: '/demo',
        lazy: async () => ({ Component: (await import('./pages/demo.tsx')).DemoPage }),
      },
      { path: '*', Component: UnknownPage },
    ],
  },
];

export function App({ router }: { router: DataRouter }) {
  const [client] = useState(createQueryClient);
  const lastHeading = useRef<HTMLElement>(null);
  return (
    <QueryClientProvider client={client}>
      <LastHeading value={lastHeading}>
        <RouterProvider router={router} />
      </LastHeading>
    </QueryClientProvider>
  );
}
