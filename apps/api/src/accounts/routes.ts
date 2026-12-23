import type { FastifyPluginAsync } from 'fastify';
import type { Deps } from '../deps.ts';

/** Sign-in, boards and members, under `/api`. See docs/contracts/collaboration.md. */
export function accountRoutes(_deps: Deps): FastifyPluginAsync {
  return async () => {};
}
