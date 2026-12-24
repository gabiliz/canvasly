/** Disposable Postgres and Redis (Docker), on random ports, with the real migrations applied. */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { Redis } from 'ioredis';
import { GenericContainer, Wait } from 'testcontainers';
import { buildApp } from '../src/app.ts';
import { type Config, loadConfig } from '../src/config.ts';
import { createDb } from '../src/db.ts';
import type { Deps } from '../src/deps.ts';

export const ORIGIN = 'http://localhost:5174';

export async function startStack() {
  const [postgres, redisServer] = await Promise.all([
    new PostgreSqlContainer('postgres:18-alpine').start(),
    new GenericContainer('redis:8-alpine')
      .withExposedPorts(6379)
      .withWaitStrategy(
        Wait.forAll([Wait.forLogMessage('Ready to accept connections'), Wait.forListeningPorts()]),
      )
      .start(),
  ]);
  const config = loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    PUBLIC_ORIGIN: ORIGIN,
    DATABASE_URL: postgres.getConnectionUri(),
    REDIS_URL: `redis://${redisServer.getHost()}:${redisServer.getMappedPort(6379)}`,
    JWT_SECRET: 'test-secret-test-secret-test-secret',
  });
  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: join(import.meta.dirname, '..'),
    env: { ...process.env, DATABASE_URL: config.DATABASE_URL },
    stdio: 'pipe',
  });
  const closers: (() => Promise<unknown>)[] = [];

  return {
    config,
    /** One API instance with its own connections. Call it twice to test that instances talk. */
    async startApp(changes: Partial<Config> = {}) {
      const ownConfig = { ...config, ...changes };
      const db = createDb(ownConfig.DATABASE_URL);
      const redis = new Redis(ownConfig.REDIS_URL);
      const deps: Deps = { config: ownConfig, db, redis };
      const app = await buildApp(deps);
      closers.push(async () => {
        await app.close();
        await Promise.all([db.$disconnect(), redis.quit()]);
      });
      return { app, deps };
    },
    async stop() {
      await Promise.all(closers.map((close) => close()));
      await Promise.all([postgres.stop(), redisServer.stop()]);
    },
  };
}

export type Stack = Awaited<ReturnType<typeof startStack>>;
