import type { ErrorResponse, HealthResponse } from '@canvasly/shared';
import fastifyCookie from '@fastify/cookie';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import fastify, { type FastifyError } from 'fastify';
import { ZodError } from 'zod';
import { accountRoutes } from './accounts/routes.ts';
import type { Deps } from './deps.ts';
import { HttpError } from './errors.ts';
import { realtimeRoutes } from './realtime/routes.ts';
import { isPage, serveWebApp } from './web-app.ts';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function buildApp(deps: Deps) {
  const { config } = deps;
  const app = fastify({
    trustProxy: (_address, hop) => hop < config.TRUST_PROXY_HOPS,
    logger: {
      level: config.LOG_LEVEL,
      redact: ['req.headers.cookie', 'req.headers.authorization'],
      ...(config.NODE_ENV === 'development' && { transport: { target: 'pino-pretty' } }),
    },
  });

  app.setErrorHandler((error: FastifyError | HttpError | ZodError, request, reply) => {
    const send = (status: number, body: ErrorResponse) => reply.code(status).send(body);
    if (error instanceof ZodError)
      return send(400, {
        error: 'invalid_request',
        message: 'The request is not valid.',
        details: error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
      });
    if (error instanceof HttpError)
      return send(error.statusCode, { error: error.code, message: error.message });
    const status = error.statusCode ?? 500;
    if (status === 429)
      return send(429, { error: 'rate_limited', message: 'Too many requests. Try again soon.' });
    if (status < 500) return send(status, { error: 'invalid_request', message: error.message });
    request.log.error({ err: error }, 'unexpected error');
    return send(500, { error: 'internal_error', message: 'Something went wrong.' });
  });
  app.setNotFoundHandler((request, reply) => {
    if (config.WEB_ROOT && isPage(request)) return reply.sendFile('index.html');
    const body: ErrorResponse = { error: 'not_found', message: 'Not found.' };
    return reply.code(404).send(body);
  });

  const isHttps = config.PUBLIC_ORIGIN.startsWith('https:');
  await app.register(fastifyHelmet, {
    contentSecurityPolicy: {
      directives: {
        // Not every browser counts a WebSocket of the same host as 'self'.
        'connect-src': ["'self'", config.PUBLIC_ORIGIN.replace(/^http/, 'ws')],
        // Safari would also upgrade localhost, where there is no HTTPS.
        'upgrade-insecure-requests': isHttps ? [] : null,
      },
    },
  });
  // Before the rate limit, which only covers what comes after it: one page needs many files.
  if (config.WEB_ROOT) await serveWebApp(app, config.WEB_ROOT);
  await app.register(fastifyRateLimit, { max: 300, timeWindow: '1 minute' });
  await app.register(fastifyCookie);

  // SameSite=Lax already keeps the cookies out of cross-site writes. This is a second check, and the
  // only one for WebSockets, which are GET requests that browsers allow from any site.
  app.addHook('onRequest', async (request) => {
    const isWebSocket = request.headers.upgrade?.toLowerCase() === 'websocket';
    if (SAFE_METHODS.has(request.method) && !isWebSocket) return;
    if (request.headers.origin !== config.PUBLIC_ORIGIN)
      throw new HttpError(403, 'bad_origin', 'Requests must come from the Canvasly web app.');
  });

  // Liveness only: it says the process is up, not that Postgres or Redis are reachable.
  app.get('/health', { logLevel: 'warn' }, async (): Promise<HealthResponse> => ({ status: 'ok' }));
  await app.register(accountRoutes(deps), { prefix: '/api' });
  await app.register(realtimeRoutes(deps));

  return app;
}
