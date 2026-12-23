/** Every open connection and room of this instance. */
import { CLOSE_CODES } from '@canvasly/shared';
import type { WebSocket } from '@fastify/websocket';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { type AccessChange, findRole, type Identity, readIdentity } from '../access.ts';
import type { Deps } from '../deps.ts';
import { type Access, Connection, GOING_AWAY, INTERNAL_ERROR } from './connection.ts';
import { Fanout } from './fanout.ts';
import { Room } from './room.ts';

const PING_MS = 30_000;
/** Access changes are published, but a message can be lost and a session can expire. */
const ACCESS_CHECK_MS = 60_000;
const SHUTDOWN_LIMIT_MS = 8_000;

const boardIdSchema = z.uuid();

export class Hub {
  readonly #deps: Deps;
  readonly #log: FastifyBaseLogger;
  readonly #fanout: Fanout;
  readonly #rooms = new Map<string, Room>();
  /**
   * Rooms that broke and still have changes to store, by board. There is at most one for each,
   * because the next room waits for it before it opens.
   */
  readonly #broken = new Map<string, { room: Room; stored: Promise<void> }>();
  /** The board each connection asked for. */
  readonly #connections = new Map<Connection, string>();
  readonly #timers: readonly NodeJS.Timeout[];
  #closing = false;

  constructor(deps: Deps, log: FastifyBaseLogger) {
    this.#deps = deps;
    this.#log = log;
    this.#fanout = new Fanout(deps.redis, log, () => {
      for (const room of this.#rooms.values()) room.announce();
    });
    this.#timers = [
      setInterval(() => {
        for (const connection of this.#connections.keys()) connection.ping();
      }, PING_MS),
      setInterval(() => void this.#recheckAll(), ACCESS_CHECK_MS),
    ];
  }

  connect(socket: WebSocket, request: FastifyRequest, boardId: string): void {
    const connection = new Connection(socket);
    if (this.#closing) {
      connection.close(GOING_AWAY);
      return;
    }
    // Upper case ids are valid too, and must not open a second room for the same board.
    const id = boardId.toLowerCase();
    this.#connections.set(connection, id);
    connection.onClose(() => this.#connections.delete(connection));
    const authorized = this.#authorize(connection, request, id);
    connection.authorized = authorized.catch(() => {});
    this.#open(connection, id, authorized).catch((error: unknown) => {
      this.#log.error({ err: error, boardId: id }, 'could not open a board');
      connection.close(INTERNAL_ERROR);
    });
  }

  /** Checks again the connections that a change may affect. */
  accessChanged(change: AccessChange): void {
    for (const [connection, boardId] of this.#connections) {
      const isAffected =
        'boardId' in change
          ? boardId === change.boardId
          : connection.identity?.sessionId === change.sessionId;
      if (isAffected) void this.#recheck(connection, boardId);
    }
  }

  /** Closes the connections and stores every change. */
  async close(): Promise<void> {
    this.#closing = true;
    for (const timer of this.#timers) clearInterval(timer);
    for (const connection of this.#connections.keys()) connection.close(GOING_AWAY);
    const broken = [...this.#broken.values()].map(({ room }) => room);
    const rooms = [...this.#rooms.values(), ...broken];
    await Promise.all(rooms.map((room) => room.shutdown(SHUTDOWN_LIMIT_MS)));
    this.#rooms.clear();
    this.#fanout.close();
  }

  async #authorize(connection: Connection, request: FastifyRequest, boardId: string) {
    const identity = await readIdentity(this.#deps, request);
    if (!identity) return connection.close(CLOSE_CODES.unauthenticated);
    connection.identity = identity;
    const access = await this.#readAccess(identity, boardId);
    if (typeof access === 'number') connection.close(access);
    else connection.access = access;
  }

  async #open(connection: Connection, boardId: string, authorized: Promise<void>): Promise<void> {
    await authorized;
    if (connection.closed) return;
    const room = this.#roomOf(boardId);
    room.join(connection);
    await room.ready;
    if (!connection.closed) room.listen(connection);
  }

  #roomOf(boardId: string): Room {
    const open = this.#rooms.get(boardId);
    if (open) return open;
    const remove = () => {
      // A load can fail after its room was already removed as empty, when a newer one is in place.
      if (this.#rooms.get(boardId) === room) this.#rooms.delete(boardId);
      room.destroy();
    };
    const { db } = this.#deps;
    const room = new Room({
      boardId,
      db,
      fanout: this.#fanout,
      log: this.#log,
      onEmpty: remove,
      onBroken: (stored) => {
        this.#log.error({ boardId }, 'an update broke a board, which has to be loaded again');
        // The room destroys itself, after it says goodbye for its connections.
        if (this.#rooms.get(boardId) === room) this.#rooms.delete(boardId);
        this.#broken.set(boardId, { room, stored });
        void stored.then(() => this.#broken.delete(boardId));
      },
      storedBefore: this.#broken.get(boardId)?.stored,
    });
    this.#rooms.set(boardId, room);
    // Whoever comes next gets a new room, and with it another try.
    room.ready.catch(remove);
    return room;
  }

  /** What the user may do on the board now, or the code to close the connection with. */
  async #readAccess({ userId, sessionId }: Identity, boardId: string): Promise<Access | number> {
    const session = await this.#deps.db.session.findUnique({
      where: { id: sessionId, userId, expiresAt: { gt: new Date() } },
      select: { user: { select: { name: true } } },
    });
    if (!session) return CLOSE_CODES.unauthenticated;
    if (!boardIdSchema.safeParse(boardId).success) return CLOSE_CODES.notFound;
    const role = await findRole(this.#deps, userId, boardId);
    return role ? { role, userName: session.user.name } : CLOSE_CODES.notFound;
  }

  async #recheckAll(): Promise<void> {
    // One at a time, to leave the database to the requests.
    for (const [connection, boardId] of this.#connections) await this.#recheck(connection, boardId);
  }

  async #recheck(connection: Connection, boardId: string): Promise<void> {
    // The first check may have read the database just before this change.
    await connection.authorized;
    if (connection.closed || !connection.identity) return;
    try {
      const access = await this.#readAccess(connection.identity, boardId);
      if (typeof access === 'number') connection.close(access);
      else if (access.role !== connection.access?.role) connection.close(CLOSE_CODES.accessChanged);
    } catch (error) {
      // A database failure must not disconnect everyone. The next check tries again.
      this.#log.error({ err: error, boardId }, 'could not check the access to a board');
    }
  }
}
