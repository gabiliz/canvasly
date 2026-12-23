import { fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { expect, test } from 'vitest';
import { App } from './app.tsx';
import { stubCanvas } from './test-canvas.ts';

test('shows the board with zoom controls and has no axe violations', async () => {
  stubCanvas({ width: 800, height: 600 });
  const { container } = render(<App />);

  expect(screen.getByRole('img', { name: 'Whiteboard with 5000 elements' })).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
  fireEvent.click(screen.getByRole('button', { name: 'Zoom 125%, reset to 100%' }));
  expect(screen.getByRole('button', { name: 'Zoom 100%, reset to 100%' })).toBeDefined();

  // jsdom has no layout, so it cannot measure contrast.
  const { violations } = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false } },
  });
  expect(violations).toEqual([]);
});
