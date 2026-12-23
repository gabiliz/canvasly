import { healthResponseSchema } from '@canvasly/shared';
import { expect, test } from 'vitest';
import { buildApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';

test('GET /health answers with the shared schema', async () => {
  await using app = await buildApp(loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent' }));

  const response = await app.inject('/health');

  expect(response.statusCode).toBe(200);
  expect(healthResponseSchema.parse(response.json())).toEqual({ status: 'ok' });
});

test('an invalid environment stops the boot and lists every problem', () => {
  const load = () => loadConfig({ PORT: 'abc', LOG_LEVEL: 'loud' });

  expect(load).toThrow(/PORT/);
  expect(load).toThrow(/LOG_LEVEL/);
});
