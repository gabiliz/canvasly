import { defineConfig, devices } from '@playwright/test';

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
});
