import { defineConfig, devices } from '@playwright/test';
import { INSTANCES } from './stack.ts';

export default defineConfig({
  testDir: 'tests',
  globalSetup: './global-setup.ts',
  // Some tests stop services that every test uses.
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['github'], ['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 60_000,
  // After a failure, the app waits longer each time before it connects again.
  expect: { timeout: 20_000 },
  use: {
    ...devices['Desktop Chrome'],
    trace: 'retain-on-failure',
  },
  // One web server for each instance, so the address decides which one a browser uses. Vite has a
  // lock against starting twice by mistake.
  webServer: INSTANCES.map(({ api, web }) => ({
    command: `pnpm --filter @canvasly/web exec vite preview --port ${new URL(web).port} --strictPort --bypass-lock`,
    env: { API_URL: api },
    url: web,
    reuseExistingServer: false,
  })),
});
