/** Sign-ins and their refresh tokens. See docs/adr/0004-sessions-and-cookies.md. */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { User } from '@canvasly/shared';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { publishAccessChange, readIdentity } from '../access.ts';
import type { Deps } from '../deps.ts';
import { HttpError } from '../errors.ts';

export const REFRESH_TOKEN_SECONDS = 30 * 24 * 60 * 60;
const GRACE_MS = 30_000;

/** The columns of `User` that may leave the API: everything except the password hash. */
export const publicUser = { id: true, email: true, name: true } as const;

/** The token is `<session id>.<secret>`: the id finds the row and the secret proves the right to it. */
const tokenSchema = z.templateLiteral([z.uuid(), '.', z.string().regex(/^[\w-]{43}$/)]);

// The secret has 256 random bits, so it cannot be guessed from a fast hash as a password could.
const hashSecret = (secret: string) => createHash('sha256').update(secret).digest('hex');
const newSecret = () => randomBytes(32).toString('base64url');
const newExpiry = () => new Date(Date.now() + REFRESH_TOKEN_SECONDS * 1000);

function parseToken(token: string | undefined) {
  const result = tokenSchema.safeParse(token);
  if (!result.success) return null;
  const [sessionId = '', secret = ''] = result.data.split('.');
  return { sessionId, tokenHash: hashSecret(secret) };
}

const sameHash = (a: string, b: string) => timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function startSession({ db }: Deps, userId: string) {
  const secret = newSecret();
  const { id } = await db.session.create({
    data: { userId, tokenHash: hashSecret(secret), expiresAt: newExpiry() },
  });
  return { sessionId: id, refreshToken: `${id}.${secret}` };
}

export interface Renewal {
  readonly user: User;
  readonly sessionId: string;
  /** `null` in the grace period: the request that rotated the token already sent the new one. */
  readonly refreshToken: string | null;
}

/** Replaces the refresh token. `null` means the token is not good and the session, if any, ended. */
export async function renewSession(
  deps: Deps,
  token: string | undefined,
  log: FastifyBaseLogger,
): Promise<Renewal | null> {
  const presented = parseToken(token);
  if (!presented) return null;
  const { sessionId, tokenHash } = presented;
  const now = new Date();
  const secret = newSecret();

  // One conditional update, so only one of two simultaneous requests can rotate the token.
  const { count } = await deps.db.session.updateMany({
    where: { id: sessionId, tokenHash, expiresAt: { gt: now } },
    data: {
      tokenHash: hashSecret(secret),
      previousTokenHash: tokenHash,
      rotatedAt: now,
      expiresAt: newExpiry(),
    },
  });
  const session = await deps.db.session.findUnique({
    where: { id: sessionId },
    include: { user: { select: publicUser } },
  });
  if (!session) return null;
  const { user, previousTokenHash, rotatedAt, expiresAt } = session;
  if (count === 1) return { user, sessionId, refreshToken: `${sessionId}.${secret}` };

  const inGrace =
    previousTokenHash !== null &&
    sameHash(previousTokenHash, tokenHash) &&
    rotatedAt !== null &&
    now.getTime() - rotatedAt.getTime() <= GRACE_MS &&
    expiresAt > now;
  if (inGrace) return { user, sessionId, refreshToken: null };

  // Expired, or a token that was already replaced: someone may have stolen it.
  await endSession(deps, sessionId, log);
  return null;
}

export async function endSession(
  deps: Deps,
  sessionId: string,
  log: FastifyBaseLogger,
): Promise<void> {
  await deps.db.session.deleteMany({ where: { id: sessionId } });
  publishAccessChange(deps, { sessionId }, log);
}

/** The session to end on sign-out. The access token may have expired, so it is the second choice. */
export async function findSessionId(
  deps: Deps,
  request: FastifyRequest,
  refreshToken: string | undefined,
): Promise<string | null> {
  const fromRefresh = parseToken(refreshToken)?.sessionId;
  return fromRefresh ?? (await readIdentity(deps, request))?.sessionId ?? null;
}

/**
 * The signed-in user, or a 401. It also looks the session up, so signing out or detecting a stolen
 * token works at once instead of when the access token expires.
 */
export async function requireUser(deps: Deps, request: FastifyRequest): Promise<User> {
  const identity = await readIdentity(deps, request);
  const session =
    identity &&
    (await deps.db.session.findUnique({
      where: { id: identity.sessionId, userId: identity.userId, expiresAt: { gt: new Date() } },
      select: { user: { select: publicUser } },
    }));
  if (!session) throw unauthenticated();
  return session.user;
}

export const unauthenticated = () => new HttpError(401, 'unauthenticated', 'Sign in to continue.');
