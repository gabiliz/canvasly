import type { HealthResponse } from '@canvasly/shared';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import fastify from 'fastify';
import type { Config } from './config.ts';

export async function buildApp(config: Config) {
  const app = fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: ['req.headers.cookie', 'req.headers.authorization'],
      ...(config.NODE_ENV === 'development' && { transport: { target: 'pino-pretty' } }),
    },
  });

  await app.register(fastifyHelmet);
  await app.register(fastifyRateLimit, { max: 300, timeWindow: '1 minute' });

  // Liveness only: it says the process is up, not that Postgres or Redis are reachable.
  app.get('/health', async (): Promise<HealthResponse> => ({ status: 'ok' }));

  return app;
}
