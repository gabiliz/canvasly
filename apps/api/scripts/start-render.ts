/**
 * Starts the server on the free plan of Render, which has no separate step for migrations and stops
 * the server when nobody uses it. The migration command takes about 30 seconds with 0.1 CPU, so it
 * only runs when there is something to do, and not every time that a visitor wakes the server up.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { createDb } from '../src/db.ts';

process.chdir(new URL('..', import.meta.url).pathname);
process.env.PUBLIC_ORIGIN ??= process.env.RENDER_EXTERNAL_URL;

async function isMigrated(): Promise<boolean> {
  const db = createDb(process.env.DATABASE_URL ?? '');
  try {
    const applied = await db.$queryRaw<{ name: string }[]>`
      SELECT migration_name AS name FROM _prisma_migrations WHERE finished_at IS NOT NULL`;
    const names = new Set(applied.map(({ name }) => name));
    return readdirSync('prisma/migrations', { withFileTypes: true }).every(
      (entry) => !entry.isDirectory() || names.has(entry.name),
    );
  } catch {
    // A new database, or one that does not answer. The command creates the first and explains the other.
    return false;
  } finally {
    await db.$disconnect();
  }
}

if (!(await isMigrated()))
  execFileSync('node_modules/.bin/prisma', ['migrate', 'deploy'], { stdio: 'inherit' });
// In this process, so that the server gets SIGTERM and stores what is pending.
await import('../src/server.ts');
