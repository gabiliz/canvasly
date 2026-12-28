import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/** Another address runs the app against another API instance. */
const api = process.env.API_URL ?? 'http://127.0.0.1:4100';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    strictPort: true,
    // One origin for the web app and the API, as in production, so cookies need no exceptions.
    proxy: {
      '/api': api,
      '/ws': { target: api, ws: true },
    },
  },
  build: {
    // The benchmark uses top-level await, and it is part of the site so anyone can run it.
    target: 'es2022',
    rolldownOptions: { input: ['index.html', 'bench.html'] },
  },
  // The drawing worker loads the code highlighter only when there is code.
  worker: { format: 'es' },
  test: {
    environment: 'jsdom',
  },
});
