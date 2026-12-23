import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    strictPort: true,
    // One origin for the web app and the API, as in production, so cookies need no exceptions.
    proxy: {
      '/api': 'http://127.0.0.1:4100',
      '/ws': { target: 'ws://127.0.0.1:4100', ws: true },
    },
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
