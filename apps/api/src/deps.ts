import type { Redis } from 'ioredis';
import type { Config } from './config.ts';
import type { Db } from './db.ts';

/** What every part of the API gets. The server creates them once and closes them at the end. */
export interface Deps {
  readonly config: Config;
  readonly db: Db;
  /** For commands and publishing. Subscribing needs its own connection: `redis.duplicate()`. */
  readonly redis: Redis;
}
