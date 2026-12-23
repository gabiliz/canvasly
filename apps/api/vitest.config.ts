import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Pulling the images on a cold machine can take a while.
    hookTimeout: 180_000,
  },
});
