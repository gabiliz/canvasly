/** The real process, because how it ends also depends on what `server.ts` closes after the app. */
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { type AddressInfo, createServer } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { startProxy } from './proxy.ts';
import {
  createBoard,
  createUser,
  eventually,
  type Instance,
  open,
  startInstance,
  wait,
} from './realtime/client.ts';
import { type Stack, startStack } from './stack.ts';

let stack: Stack;
let helper: Instance;
const processes: ChildProcess[] = [];
beforeAll(async () => {
  stack = await startStack();
  helper = await startInstance(stack);
});
afterAll(async () => {
  for (const server of processes) server.kill('SIGKILL');
  await stack.stop();
});

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

async function startServer(databaseUrl: string) {
  const port = await freePort();
  const env = Object.entries({ ...stack.config, DATABASE_URL: databaseUrl, PORT: port });
  const server = spawn(process.execPath, ['src/server.ts'], {
    cwd: join(import.meta.dirname, '..'),
    env: {
      PATH: process.env.PATH,
      ...Object.fromEntries(env.map(([name, value]) => [name, String(value)])),
      LOG_LEVEL: 'error',
    },
  });
  processes.push(server);
  let logs = '';
  for (const output of [server.stdout, server.stderr])
    output.on('data', (data) => {
      logs += data;
    });
  await eventually(async () => {
    expect((await fetch(`http://127.0.0.1:${port}/health`)).ok).toBe(true);
  }, 10_000);
  return {
    instance: { ...helper, url: `ws://127.0.0.1:${port}` },
    logs: () => logs,
    async stop() {
      const started = performance.now();
      const exited = once(server, 'exit');
      server.kill('SIGTERM');
      const [code] = await exited;
      return { code, seconds: (performance.now() - started) / 1000 };
    },
  };
}

test('a normal stop stores what is pending and ends without an error', async () => {
  const server = await startServer(stack.config.DATABASE_URL);
  const user = await createUser(helper.deps);
  const boardId = await createBoard(helper.deps, user);
  const [a, b] = await Promise.all([
    open(server.instance, boardId, user),
    open(server.instance, boardId, user),
  ]);
  a.elements.set('a', 1);
  await eventually(() => expect(b.elements.size).toBe(1));
  const { code, seconds } = await server.stop();
  expect(code).toBe(0);
  expect(seconds).toBeLessThan(5);
  expect((await open(helper, boardId, user)).elements.toJSON()).toEqual({ a: 1 });
}, 30_000);

test('a stop ends in time when Postgres never answers', async () => {
  const proxy = await startProxy(stack.config.DATABASE_URL);
  const server = await startServer(proxy.url);
  const user = await createUser(helper.deps);
  const client = await open(server.instance, await createBoard(helper.deps, user), user);
  proxy.freeze();
  client.elements.set('a', 1);
  // Enough for the first attempt to start.
  await wait(500);
  const { seconds } = await server.stop();
  // Docker kills it after 10.
  expect(seconds).toBeLessThan(9.8);
  expect(server.logs()).toContain('closing with board updates not stored');
  proxy.stop();
}, 40_000);
