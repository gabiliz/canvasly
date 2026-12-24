/** The built web app, on the same origin as the API, because the cookies need it. */
import fastifyStatic from '@fastify/static';
import type { FastifyInstance, FastifyRequest } from 'fastify';

/** What is under these is never a page, so a wrong address there is a 404. */
const NOT_PAGES = /^\/(api|ws|assets)(\/|$)/;

export async function serveWebApp(app: FastifyInstance, root: string): Promise<void> {
  await app.register(fastifyStatic, {
    root,
    // One route for each file that exists. The others go to the not found handler.
    wildcard: false,
    preCompressed: true,
    cacheControl: false,
    setHeaders: (reply, path) => {
      // The names in `assets` have a hash of the content. The pages must always be the latest.
      const isHashed = path.startsWith(`${root}/assets/`);
      reply.header('cache-control', isHashed ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });
}

/** Whether a browser is opening an address that the router of the web app may know. */
export function isPage({ method, url, headers }: FastifyRequest): boolean {
  return (
    (method === 'GET' || method === 'HEAD') &&
    !NOT_PAGES.test(url.split('?', 1)[0] ?? '') &&
    (headers.accept?.includes('text/html') ?? false)
  );
}
