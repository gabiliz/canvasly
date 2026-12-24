import { Redis } from 'ioredis';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createDb } from './db.ts';

const config = loadConfig(process.env);
const db = createDb(config.DATABASE_URL);
const redis = new Redis(config.REDIS_URL);
const app = await buildApp({ config, db, redis });
redis.on('error', (error) => app.log.error({ err: error }, 'redis error'));

/** Longer than saving the open boards may take, and shorter than the 10 s that Docker waits. */
const STOP_LIMIT_MS = 9_000;

// Runs after the routes' own hooks, so they can still save what is pending.
app.addHook('onClose', async () => {
  // Without a connection, `quit` would wait for Redis to come back.
  if (redis.status !== 'ready') redis.disconnect();
  await Promise.all([db.$disconnect(), redis.status === 'ready' && redis.quit()]);
});

function stop(): void {
  // Requests in progress and disconnecting also wait for Postgres and Redis, which may never answer.
  setTimeout(() => {
    app.log.error('could not stop in time');
    process.exit(1);
  }, STOP_LIMIT_MS).unref();
  app.close().catch((error: unknown) => {
    app.log.error({ err: error }, 'could not stop normally');
    process.exit(1);
  });
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, stop);

await app.listen({ host: config.HOST, port: config.PORT });
