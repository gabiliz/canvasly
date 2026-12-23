import type { FastifyPluginAsync } from 'fastify';
import type { Deps } from '../deps.ts';

/** The WebSocket of each board, `/ws/boards/:id`. See docs/contracts/collaboration.md. */
export function realtimeRoutes(_deps: Deps): FastifyPluginAsync {
  return async () => {};
}
