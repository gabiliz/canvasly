import { MAX_MESSAGE_BYTES } from '@canvasly/shared';
import fastifyWebsocket from '@fastify/websocket';
import type { FastifyPluginAsync } from 'fastify';
import { subscribeToAccessChanges } from '../access.ts';
import type { Deps } from '../deps.ts';
import { INTERNAL_ERROR } from './connection.ts';
import { Hub } from './hub.ts';

/** The WebSocket of each board, `/ws/boards/:id`. See docs/contracts/collaboration.md. */
export function realtimeRoutes(deps: Deps): FastifyPluginAsync {
  return async (app) => {
    const hub = new Hub(deps, app.log);
    const unsubscribe = await subscribeToAccessChanges(deps, (change) => hub.accessChanged(change));

    // Before `onClose`, where the database and Redis are disconnected, and before the plugin's own
    // hook, which would close the connections without a code.
    app.addHook('preClose', async () => {
      await hub.close();
      await unsubscribe().catch((error: unknown) => {
        app.log.warn({ err: error }, 'could not unsubscribe from access changes');
      });
    });

    await app.register(fastifyWebsocket, {
      options: { maxPayload: MAX_MESSAGE_BYTES },
      // The default also cuts the connection, and the client would not get the code that `ws` sends,
      // such as 1009 for a message that is too big.
      errorHandler: (error, socket, request) => {
        request.log.info({ err: error }, 'websocket error');
        socket.close(INTERNAL_ERROR);
      },
    });
    app.get<{ Params: { id: string } }>(
      '/ws/boards/:id',
      { websocket: true },
      (socket, request) => {
        hub.connect(socket, request, request.params.id);
      },
    );
  };
}
