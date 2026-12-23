import { expect, test } from 'vitest';
import { loginPath, returnPath } from './return-path.ts';

const back = (next: string) => returnPath(`?${new URLSearchParams({ next })}`);

test('comes back to the same page, with its search', () => {
  const path = loginPath({ pathname: '/boards/1', search: '?a=1&b=2' });
  expect(returnPath(path.slice(path.indexOf('?')))).toBe('/boards/1?a=1&b=2');
  expect(returnPath('')).toBe('/');
});

test.each([
  'https://evil.example',
  '//evil.example',
  '/\\evil.example',
  '/\t/evil.example',
  '/.//evil.example',
  'javascript:alert(1)',
  'boards/1',
])('does not leave the app for %j', (next) => {
  expect(back(next)).toBe('/');
});
