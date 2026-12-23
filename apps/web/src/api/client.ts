import { type ErrorCode, errorResponseSchema, userSchema } from '@canvasly/shared';
import type { z } from 'zod';

/** Why a request failed. The message is written for the person using the app. */
export class ApiError extends Error {
  /** `unreachable`: no answer at all. `unexpected`: an answer that the contract does not have. */
  readonly code: ErrorCode | 'unreachable' | 'unexpected';

  constructor(code: ApiError['code'], message: string) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
  }
}

export const hasCode = (error: unknown, code: ApiError['code']): boolean =>
  error instanceof ApiError && error.code === code;

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

interface RequestOptions<S extends z.ZodType> {
  /** What the answer looks like. `z.undefined()` when it has no body. */
  readonly answer: S;
  readonly body?: unknown;
  readonly signal?: AbortSignal;
}

let refreshing: Promise<boolean> | null = null;
let refreshes = 0;

/**
 * Gets a new access token, once for everyone who asks at the same time. Resolves to whether the user
 * is still signed in, and rejects when there is no way to know, such as without a connection.
 */
export function refreshSession(): Promise<boolean> {
  refreshing ??= send('POST', '/auth/refresh', { answer: userSchema })
    .then(
      () => {
        refreshes++;
        return true;
      },
      (error: unknown) => {
        if (hasCode(error, 'unauthenticated')) return false;
        throw error;
      },
    )
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

/** Calls the API. When the access token has expired, gets a new one and tries once more. */
export async function request<S extends z.ZodType>(
  method: Method,
  path: string,
  options: RequestOptions<S>,
): Promise<z.output<S>> {
  const refreshesBefore = refreshes;
  try {
    return await send(method, path, options);
  } catch (error) {
    if (!hasCode(error, 'unauthenticated')) throw error;
    // The session may have been refreshed for another request while this one was on its way.
    if (refreshes === refreshesBefore && !(await refreshSession())) throw error;
    return send(method, path, options);
  }
}

async function send<S extends z.ZodType>(
  method: Method,
  path: string,
  { answer, body, signal }: RequestOptions<S>,
): Promise<z.output<S>> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      signal: signal ?? null,
      ...(body !== undefined && {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
      }),
    });
  } catch {
    throw new ApiError(
      'unreachable',
      'Canvasly could not be reached. Check your connection and try again.',
    );
  }
  // A proxy in front of the API answers with HTML when the API is down.
  const content: unknown =
    response.status === 204 ? undefined : await response.json().catch(() => undefined);
  if (response.ok) {
    const parsed = answer.safeParse(content);
    if (parsed.success) return parsed.data;
  } else {
    const parsed = errorResponseSchema.safeParse(content);
    if (parsed.success) throw new ApiError(parsed.data.error, parsed.data.message);
  }
  throw new ApiError('unexpected', 'Something went wrong. Try again soon.');
}
