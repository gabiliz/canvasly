import { Redis } from 'ioredis';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createDb } from './db.ts';

const config = loadConfig(process.env);
const db = createDb(config.DATABASE_URL);
const redis = new Redis(config.REDIS_URL);
const app = await buildApp({ config, db, redis });
redis.on('error', (error) => app.log.error({ err: error }, 'redis error'));

// Runs after the routes' own hooks, so they can still save what is pending.
app.addHook('onClose', async () => {
  await Promise.all([db.$disconnect(), redis.quit()]);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close());
}

await app.listen({ host: config.HOST, port: config.PORT });
