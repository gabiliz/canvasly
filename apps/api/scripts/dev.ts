/** Development server, with defaults for the services in docker-compose.yml. */
import { execFileSync } from 'node:child_process';

const defaults: Record<string, string> = {
  PUBLIC_ORIGIN: 'http://localhost:5174',
  DATABASE_URL: 'postgresql://canvasly:canvasly@127.0.0.1:5434/canvasly',
  REDIS_URL: 'redis://127.0.0.1:6380',
  JWT_SECRET: 'development-only-secret-development-only',
};
for (const [name, value] of Object.entries(defaults)) process.env[name] ??= value;

execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], { stdio: 'inherit' });
await import('../src/server.ts');
