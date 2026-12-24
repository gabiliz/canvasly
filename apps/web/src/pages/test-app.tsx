import type { Board, ErrorCode, User } from '@canvasly/shared';
import { act, cleanup, configure, render } from '@testing-library/react';
import axe from 'axe-core';
import { createMemoryRouter } from 'react-router';
import { expect, onTestFinished, vi } from 'vitest';
import { App, routes } from '../app.tsx';

// Pages load when they open, which can take over a second while other tests keep the computer busy.
configure({ asyncUtilTimeout: 5_000 });

export const testId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const ANA: User = { id: testId(1), email: 'ana@example.com', name: 'Ana' };

export const testBoard = (n: number, board: Partial<Board> = {}): Board => ({
  id: testId(n),
  title: `Board ${n}`,
  role: 'owner',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
  ...board,
});

export const answer = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });
export const refuse = (status: number, error: ErrorCode, message = error as string) =>
  answer(status, { error, message });

/** An answer that arrives when the test says so. */
export function lateAnswer() {
  let resolve: (response: Response) => void = () => {};
  const promise = new Promise<Response>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

type Handler = (body: unknown) => Response | Promise<Response>;

/** Answers `fetch` by method and path, such as `GET /boards`. Tests can replace routes later. */
export function stubApi(routes: Record<string, Handler>) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (path: string, { method, body }: RequestInit) => {
    const call = `${method} ${path.replace('/api', '')}`;
    calls.push(call);
    const handler = routes[call];
    if (!handler) throw new Error(`No answer for ${call}`);
    return handler(typeof body === 'string' ? JSON.parse(body) : undefined);
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  return { routes, calls, count: (call: string) => calls.filter((c) => c === call).length };
}

export const signedIn = { 'GET /auth/me': () => answer(200, ANA) };
export const signedOut = {
  'GET /auth/me': () => refuse(401, 'unauthenticated'),
  'POST /auth/refresh': () => refuse(401, 'unauthenticated'),
};

export function renderApp(path: string) {
  // jsdom does not scroll.
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const { container } = render(<App router={router} />);
  onTestFinished(cleanup);
  return {
    container,
    navigate: (to: string) => act(() => router.navigate(to)),
    address: () => router.state.location.pathname + router.state.location.search,
  };
}

/** The whole page, because dialogs are outside the container. */
export async function expectNoViolations() {
  const { violations } = await axe.run(document.body, {
    // jsdom has no layout, so it cannot measure contrast.
    rules: { 'color-contrast': { enabled: false } },
  });
  expect(violations).toEqual([]);
}
