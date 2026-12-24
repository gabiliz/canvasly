import { resolve } from 'node:path';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(0).max(65_535).default(4100),
  LOG_LEVEL: z.enum(['silent', 'error', 'warn', 'info', 'debug']).default('info'),
  /** Origin the browser uses for both the web app and the API. */
  PUBLIC_ORIGIN: z.url({ protocol: /^https?$/ }).transform((value) => new URL(value).origin),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  /** Signs the access tokens. Every instance needs the same one. */
  JWT_SECRET: z.string().min(32, 'Use at least 32 random characters.'),
  /** Number of reverse proxies in front, so rate limits see the real client address. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  /** Folder of the built web app. Without it, something else serves the app, such as Vite. */
  WEB_ROOT: z
    .string()
    .min(1)
    .transform((path) => resolve(path))
    .optional(),
});

export type Config = z.infer<typeof schema>;

/** Stops the process at boot, with every problem listed, instead of failing on the first request. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const result = schema.safeParse(env);
  if (!result.success)
    throw new Error(`Invalid environment variables:\n${z.prettifyError(result.error)}`);
  return result.data;
}
