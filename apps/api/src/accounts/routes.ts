import type { FastifyPluginAsync } from 'fastify';
import type { Deps } from '../deps.ts';
import { HttpError } from '../errors.ts';
import { authRoutes } from './auth.ts';
import { boardRoutes } from './boards.ts';

/** Sign-in, boards and members, under `/api`. See docs/contracts/collaboration.md. */
export function accountRoutes(deps: Deps): FastifyPluginAsync {
  return async (app) => {
    // `onSend` and not `onRequest`, so that errors thrown by the app's own hooks get it too.
    app.addHook('onSend', async (_request, reply) => {
      reply.header('cache-control', 'no-store');
    });
    // Without its own handler, an unknown path under `/api` would skip the hook above.
    app.setNotFoundHandler(async () => {
      throw new HttpError(404, 'not_found', 'Not found.');
    });
    await app.register(authRoutes(deps));
    await app.register(boardRoutes(deps));
  };
}
