import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    strictPort: true,
  },
  build: {
    // The benchmark uses top-level await, and it is part of the site so anyone can run it.
    target: 'es2022',
    rolldownOptions: { input: ['index.html', 'bench.html'] },
  },
  test: {
    environment: 'jsdom',
  },
});
