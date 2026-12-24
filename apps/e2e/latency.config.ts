import { defineConfig } from '@playwright/test';
import base from './playwright.config.ts';

/** Not a test, but it needs the same services. */
export default defineConfig(base, {
  testDir: 'bench',
  testMatch: 'latency.ts',
  timeout: 120_000,
  use: { trace: 'off' },
});
