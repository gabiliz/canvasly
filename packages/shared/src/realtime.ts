import { z } from 'zod';

/** First varint of every WebSocket message. The rest is what `y-protocols` writes. */
export const MESSAGE_SYNC = 0;
export const MESSAGE_AWARENESS = 1;

/** Bigger messages close the connection with 1009, which `ws` does by itself. */
export const MAX_MESSAGE_BYTES = 5 * 1024 * 1024;

/**
 * Why the server closed the connection. A browser cannot read the HTTP status of a refused upgrade,
 * so the server accepts it and closes with one of these before sending anything else.
 */
export const CLOSE_CODES = {
  /** No valid access token. Refresh the session and connect again. */
  unauthenticated: 4401,
  /** The board does not exist or the user is not a member. Read it again, and leave if it is gone. */
  notFound: 4404,
  /** The role changed. Read it again and reconnect. */
  accessChanged: 4409,
  /** Too many messages. Reconnect with backoff. */
  rateLimited: 4429,
} as const;

const coordinate = z.number().finite();

/** Every message has all of them, so this also limits how much someone sends while they point. */
export const MAX_LASER_POINTS = 32;

/** What each client tells the others about itself, through Yjs awareness. */
export const awarenessStateSchema = z.object({
  user: z.object({ id: z.uuid(), name: z.string().max(60) }),
  /** World coordinates, or `null` when the pointer is not on the board. */
  cursor: z.object({ x: coordinate, y: coordinate }).nullable(),
  /** The world point in the middle of the screen, so that following works on any screen size. */
  view: z.object({ x: coordinate, y: coordinate, zoom: z.number().positive().finite() }),
  /**
   * The trail of the laser pointer that is still there, in world coordinates and the oldest point
   * first. Whoever draws it takes the old points out. Missing means none.
   */
  laser: z
    .array(z.object({ x: coordinate, y: coordinate }))
    .max(MAX_LASER_POINTS)
    .optional(),
});
export type AwarenessState = z.infer<typeof awarenessStateSchema>;

/** Name of the shared Yjs map with the elements, by id. */
export const ELEMENTS_MAP = 'elements';
