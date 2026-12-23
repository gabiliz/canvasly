/** Who may do what. Shared by the REST routes and the WebSocket, so they cannot disagree. */
import type { Role } from '@canvasly/shared';
import type { FastifyRequest } from 'fastify';
import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import type { Deps } from './deps.ts';

export const ACCESS_COOKIE = 'canvasly_access';
export const ACCESS_TOKEN_SECONDS = 15 * 60;
const ISSUER = 'canvasly';

/** Who is asking, and from which sign-in. */
export interface Identity {
  readonly userId: string;
  readonly sessionId: string;
}

const claimsSchema = z.object({ sub: z.uuid(), sid: z.uuid() });
const key = ({ config }: Deps) => new TextEncoder().encode(config.JWT_SECRET);

export function signAccessToken(deps: Deps, { userId, sessionId }: Identity): Promise<string> {
  return new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(ISSUER)
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_SECONDS}s`)
    .sign(key(deps));
}

/** The identity in the access cookie, or `null` when it is missing, invalid or expired. */
export async function readIdentity(deps: Deps, request: FastifyRequest): Promise<Identity | null> {
  const token = request.cookies[ACCESS_COOKIE];
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(deps), {
      issuer: ISSUER,
      algorithms: ['HS256'],
    });
    const claims = claimsSchema.parse(payload);
    return { userId: claims.sub, sessionId: claims.sid };
  } catch {
    return null;
  }
}

/** The user's role on a board, or `null` when they are not a member or the board does not exist. */
export async function findRole(
  { db }: Deps,
  userId: string,
  boardId: string,
): Promise<Role | null> {
  const member = await db.boardMember.findUnique({
    where: { boardId_userId: { boardId, userId } },
    select: { role: true },
  });
  return member?.role ?? null;
}

const ACCESS_CHANGED = 'canvasly:access-changed';

/** Tells every instance to check its open connections again. Call it after the change is saved. */
export async function publishAccessChange({ redis }: Deps, change: AccessChange): Promise<void> {
  await redis.publish(ACCESS_CHANGED, JSON.stringify(change));
}

/** Members or roles of a board changed, the board was deleted, or a session ended. */
export type AccessChange = { readonly boardId: string } | { readonly sessionId: string };

const accessChangeSchema = z.union([
  z.object({ boardId: z.string() }),
  z.object({ sessionId: z.string() }),
]);

/** Returns a function that stops listening. */
export async function subscribeToAccessChanges(
  { redis }: Deps,
  listener: (change: AccessChange) => void,
): Promise<() => Promise<void>> {
  const subscriber = redis.duplicate();
  subscriber.on('message', (_channel, message) => {
    listener(accessChangeSchema.parse(JSON.parse(message)));
  });
  await subscriber.subscribe(ACCESS_CHANGED);
  return async () => {
    await subscriber.quit();
  };
}
