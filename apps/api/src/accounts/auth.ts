import { randomBytes } from 'node:crypto';
import { loginSchema, registerSchema, type User } from '@canvasly/shared';
import { hash, needsRehash, verify } from 'argon2';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { ACCESS_COOKIE, ACCESS_TOKEN_SECONDS, signAccessToken } from '../access.ts';
import type { Deps } from '../deps.ts';
import { HttpError } from '../errors.ts';
import { onDbError, UNIQUE_VIOLATION } from './db-errors.ts';
import {
  endSession,
  findSessionId,
  publicUser,
  REFRESH_TOKEN_SECONDS,
  renewSession,
  requireUser,
  startSession,
  unauthenticated,
} from './sessions.ts';

export const REFRESH_COOKIE = 'canvasly_refresh';

/** The minimum that OWASP recommends for argon2id, in KiB. See docs/adr/0009-password-hashing-cost.md. */
const HASH_COST = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

/** Requests per minute from one address, which a whole office or school can share. */
const RATE_LIMITS = { register: 10, login: 20, refresh: 60 } as const;
const limited = (route: keyof typeof RATE_LIMITS) => ({
  config: { rateLimit: { max: RATE_LIMITS[route], timeWindow: '1 minute' } },
});

export function authRoutes(deps: Deps): FastifyPluginAsync {
  const { config, db } = deps;
  const cookie = {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.PUBLIC_ORIGIN.startsWith('https:'),
  } as const;
  const accessCookie = { ...cookie, path: '/' };
  const refreshCookie = { ...cookie, path: '/api/auth' };

  async function setCookies(
    reply: FastifyReply,
    user: User,
    { sessionId, refreshToken }: { sessionId: string; refreshToken: string | null },
  ) {
    const accessToken = await signAccessToken(deps, { userId: user.id, sessionId });
    reply.setCookie(ACCESS_COOKIE, accessToken, { ...accessCookie, maxAge: ACCESS_TOKEN_SECONDS });
    if (refreshToken)
      reply.setCookie(REFRESH_COOKIE, refreshToken, {
        ...refreshCookie,
        maxAge: REFRESH_TOKEN_SECONDS,
      });
  }

  return async (app) => {
    // Checked when the email is unknown, so that the answer takes as long as for a wrong password.
    const unknownUserHash = await hash(randomBytes(32), HASH_COST);

    app.post('/auth/register', limited('register'), async (request, reply): Promise<User> => {
      const { email, name, password } = registerSchema.parse(request.body);
      const user = await db.user
        .create({
          data: { email, name, passwordHash: await hash(password, HASH_COST) },
          select: publicUser,
        })
        .catch(
          onDbError(
            UNIQUE_VIOLATION,
            new HttpError(409, 'email_taken', 'There is already an account with this email.'),
          ),
        );
      await setCookies(reply, user, await startSession(deps, user.id));
      reply.code(201);
      return user;
    });

    app.post('/auth/login', limited('login'), async (request, reply): Promise<User> => {
      const { email, password } = loginSchema.parse(request.body);
      const found = await db.user.findUnique({
        where: { email },
        select: { ...publicUser, passwordHash: true },
      });
      const matches = await verify(found?.passwordHash ?? unknownUserHash, password);
      if (!found || !matches)
        throw new HttpError(401, 'invalid_credentials', 'The email or the password is wrong.');
      const { passwordHash, ...user } = found;
      if (needsRehash(passwordHash, HASH_COST)) {
        // Only if it is still the same, so that this never undoes a newer password.
        await db.user
          .updateMany({
            where: { id: user.id, passwordHash },
            data: { passwordHash: await hash(password, HASH_COST) },
          })
          .catch((error: unknown) => {
            request.log.error({ err: error }, 'could not update a password hash');
          });
      }
      await setCookies(reply, user, await startSession(deps, user.id));
      return user;
    });

    app.post('/auth/refresh', limited('refresh'), async (request, reply): Promise<User> => {
      const renewal = await renewSession(deps, request.cookies[REFRESH_COOKIE], request.log);
      if (!renewal) throw unauthenticated();
      await setCookies(reply, renewal.user, renewal);
      return renewal.user;
    });

    app.post('/auth/logout', async (request, reply) => {
      reply.clearCookie(ACCESS_COOKIE, accessCookie).clearCookie(REFRESH_COOKIE, refreshCookie);
      const sessionId = await findSessionId(deps, request, request.cookies[REFRESH_COOKIE]);
      if (sessionId) await endSession(deps, sessionId, request.log);
      return reply.code(204).send();
    });

    app.get('/auth/me', (request): Promise<User> => requireUser(deps, request));
  };
}
