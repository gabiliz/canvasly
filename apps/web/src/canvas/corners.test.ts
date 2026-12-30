import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';

const css = readFileSync(join(import.meta.dirname, '../app.css'), 'utf8');

/** The radius that the interface gets, as `app.css` writes it. */
function interfaceRadius(corners: string): string {
  const style = document.createElement('style');
  style.textContent = `:root { --forge-radius-md: 0.5rem; } ${css}`;
  document.head.append(style);
  document.body.dataset.boardCorners = corners;
  onTestFinished(() => {
    style.remove();
    delete document.body.dataset.boardCorners;
  });
  return getComputedStyle(document.body).getPropertyValue('--forge-radius-md').trim();
}

test('each choice of corners gives the interface other corners', () => {
  const radii = ['square', 'soft', 'round'].map(interfaceRadius);
  expect(radii[0]).toBe('0rem');
  expect(new Set(radii).size).toBe(3);
});
