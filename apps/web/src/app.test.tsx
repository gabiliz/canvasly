import { render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { expect, test } from 'vitest';
import { App } from './app.tsx';

test('shows a Forge button and has no axe violations', async () => {
  const { container } = render(<App />);

  expect(screen.getByRole('button', { name: 'New board' })).toBeDefined();
  // jsdom has no layout, so it cannot measure contrast.
  const { violations } = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false } },
  });
  expect(violations).toEqual([]);
});
