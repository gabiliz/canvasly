import { screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { expectNoViolations, renderApp, signedOut, stubApi } from '../test-app.tsx';

const REPOSITORY = 'https://github.com/gabiliz/canvasly';

async function open() {
  stubApi(signedOut);
  const app = renderApp('/');
  await screen.findByRole('heading', { level: 1, name: 'Draw it out, together.' });
  return app;
}

test('visitors get the start page, with one heading and its landmarks', async () => {
  await open();
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  for (const role of ['banner', 'navigation', 'main', 'contentinfo'])
    expect(screen.getByRole(role)).toBeDefined();
  expect(document.title).toBe('Canvasly');
  await expectNoViolations();
});

test('its links lead to the demo, the account pages and the source', async () => {
  await open();
  const links = screen
    .getAllByRole('link')
    .map((link) => [link.textContent, link.getAttribute('href')]);
  expect(links).toEqual([
    ['GitHub', REPOSITORY],
    ['Sign in', '/login'],
    ['Try it without an account', '/demo'],
    ['Create an account', '/register'],
    ['See the benchmarks', `${REPOSITORY}/blob/main/docs/benchmarks.md`],
    ['Open the demo', '/demo'],
    ['Source on GitHub', REPOSITORY],
  ]);
});

test('the pictures are hidden from screen readers', async () => {
  const { container } = await open();
  for (const picture of container.querySelectorAll('svg'))
    expect(picture.closest('[aria-hidden="true"]')).not.toBeNull();
});
