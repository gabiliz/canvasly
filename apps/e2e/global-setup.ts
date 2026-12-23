import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { compose } from './stack.ts';

const results = new URL('test-results/', import.meta.url);

/** Starts the services with an empty database. The returned function removes them, data included. */
export default async function setup() {
  const clean = () => compose('down', '--volumes', '--remove-orphans');
  // A run that was interrupted leaves them behind.
  await clean();
  try {
    await compose('up', '--detach', '--build', '--wait');
  } catch (error) {
    await clean();
    throw error;
  }
  return async () => {
    await mkdir(results, { recursive: true });
    await writeFile(
      fileURLToPath(new URL('services.log', results)),
      await compose('logs', '--no-color', '--timestamps'),
    );
    await clean();
  };
}
