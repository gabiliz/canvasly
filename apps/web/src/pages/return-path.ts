import type { Location } from 'react-router';

const PARAM = 'next';

/** The sign-in page, which brings people back to where they were. */
export function loginPath({ pathname, search }: Pick<Location, 'pathname' | 'search'>): string {
  return `/login?${new URLSearchParams({ [PARAM]: pathname + search })}`;
}

/**
 * Where to go after signing in. Anyone can write a link to the sign-in page, so everything that is
 * not a path inside this app goes to the boards.
 */
export function returnPath(search: string): string {
  const next = new URLSearchParams(search).get(PARAM);
  if (!next?.startsWith('/')) return '/';
  const { origin } = window.location;
  // Browsers read `/\host` and `/<tab>/host` as another site, so ask one instead of guessing.
  if (!URL.canParse(next, origin)) return '/';
  const url = new URL(next, origin);
  // `/.//host` stays on this origin, but its path alone would not.
  if (url.origin !== origin || url.pathname.startsWith('//')) return '/';
  return url.pathname + url.search + url.hash;
}
