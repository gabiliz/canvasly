/** The services of the tests: the root docker-compose.yml, under a project name of their own. */
import { execFile } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/** The same addresses as in compose.yml. */
export const INSTANCES = [
  { service: 'api-1', api: 'http://127.0.0.1:4111', web: 'http://localhost:5181' },
  { service: 'api-2', api: 'http://127.0.0.1:4112', web: 'http://localhost:5182' },
] as const;
export type Instance = (typeof INSTANCES)[number];
type Service = Instance['service'] | 'postgres' | 'redis';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../..', import.meta.url));

export async function compose(...args: string[]): Promise<string> {
  const files = ['-f', 'docker-compose.yml', '-f', 'apps/e2e/compose.yml'];
  const { stdout } = await run(
    'docker',
    ['compose', '-p', 'canvasly-e2e', ...files, '--profile', 'instances', ...args],
    { cwd: root, maxBuffer: 64 * 1024 * 1024 },
  );
  return stdout;
}

/** With SIGTERM, as a deploy does. Fails when a service had to be killed or ended with an error. */
export async function stop(...services: Service[]): Promise<void> {
  await compose('stop', ...services);
  for (const container of await containers(services)) {
    const code = await inspect(container, '{{.State.ExitCode}}');
    if (code !== '0') throw new Error(`One of ${services.join(' and ')} ended with ${code}`);
  }
}

export const kill = (...services: Service[]) => compose('kill', ...services);
export const pause = (...services: Service[]) => compose('pause', ...services);
export const unpause = (...services: Service[]) => compose('unpause', ...services);

/**
 * Waits until they answer. Not with `docker compose start`, which also runs the migrations again.
 */
export async function start(...services: Service[]): Promise<void> {
  const ids = await containers(services);
  await run('docker', ['start', ...ids]);
  const deadline = Date.now() + 30_000;
  for (const id of ids)
    while ((await inspect(id, '{{.State.Health.Status}}')) !== 'healthy') {
      if (Date.now() > deadline) throw new Error(`${services.join(' and ')} did not start`);
      await setTimeout(100);
    }
}

const inspect = async (container: string, format: string) =>
  (await run('docker', ['inspect', '-f', format, container])).stdout.trim();

async function containers(services: Service[]): Promise<string[]> {
  return (await compose('ps', '-a', '-q', ...services)).trim().split('\n');
}
