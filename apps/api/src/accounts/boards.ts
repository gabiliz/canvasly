import {
  type Board,
  boardInputSchema,
  canEdit,
  type Member,
  type Role,
  shareSchema,
  userSchema,
} from '@canvasly/shared';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { findRole, publishAccessChange } from '../access.ts';
import type { Deps } from '../deps.ts';
import { HttpError } from '../errors.ts';
import { FOREIGN_KEY_VIOLATION, onDbError, ROW_NOT_FOUND } from './db-errors.ts';
import { publicUser, requireUser } from './sessions.ts';

// Lower case, as Postgres returns them. Otherwise an owner's own id in upper case would not look like
// theirs, and other instances would not recognize the board in an access change.
const idSchema = userSchema.shape.id.toLowerCase();

const anyMember = () => true;
const isOwner = (role: Role) => role === 'owner';

const boardNotFound = () => new HttpError(404, 'not_found', 'This board does not exist.');
const ownerIsFixed = () =>
  new HttpError(400, 'invalid_request', 'The owner of a board cannot be changed or removed.');

interface BoardRow {
  readonly id: string;
  readonly title: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}
const toBoard = ({ id, title, createdAt, updatedAt }: BoardRow, role: Role): Board => ({
  id,
  title,
  role,
  createdAt: createdAt.toISOString(),
  updatedAt: updatedAt.toISOString(),
});

interface BoardParams {
  Params: { id: string };
}
interface MemberParams {
  Params: { id: string; userId: string };
}

export function boardRoutes(deps: Deps): FastifyPluginAsync {
  const { db } = deps;

  /** Who asks, the board and their role on it, or the error the contract gives for each case. */
  async function openBoard(
    request: FastifyRequest<BoardParams>,
    isAllowed: (role: Role) => boolean,
  ) {
    const user = await requireUser(deps, request);
    const id = idSchema.safeParse(request.params.id);
    const role = id.success ? await findRole(deps, user.id, id.data) : null;
    if (!id.success || !role) throw boardNotFound();
    if (!isAllowed(role)) throw new HttpError(403, 'forbidden', 'Your role does not allow this.');
    return { user, role, boardId: id.data };
  }

  return async (app) => {
    app.get('/boards', async (request): Promise<{ boards: Board[] }> => {
      const user = await requireUser(deps, request);
      const memberships = await db.boardMember.findMany({
        where: { userId: user.id },
        include: { board: true },
        orderBy: [{ board: { updatedAt: 'desc' } }, { boardId: 'asc' }],
      });
      return { boards: memberships.map(({ board, role }) => toBoard(board, role)) };
    });

    app.post('/boards', async (request, reply): Promise<Board> => {
      const user = await requireUser(deps, request);
      const { title } = boardInputSchema.parse(request.body);
      // Prisma runs a nested create in one transaction, so no board is ever left without its owner.
      const board = await db.board.create({
        data: { title, ownerId: user.id, members: { create: { userId: user.id, role: 'owner' } } },
      });
      reply.code(201);
      return toBoard(board, 'owner');
    });

    app.get<BoardParams>('/boards/:id', async (request): Promise<Board> => {
      const { boardId, role } = await openBoard(request, anyMember);
      const board = await db.board.findUnique({ where: { id: boardId } });
      if (!board) throw boardNotFound();
      return toBoard(board, role);
    });

    app.patch<BoardParams>('/boards/:id', async (request): Promise<Board> => {
      const { boardId, role } = await openBoard(request, canEdit);
      const { title } = boardInputSchema.parse(request.body);
      const board = await db.board
        .update({ where: { id: boardId }, data: { title } })
        .catch(onDbError(ROW_NOT_FOUND, boardNotFound()));
      return toBoard(board, role);
    });

    app.delete<BoardParams>('/boards/:id', async (request, reply) => {
      const { boardId } = await openBoard(request, isOwner);
      await db.board.deleteMany({ where: { id: boardId } });
      publishAccessChange(deps, { boardId }, request.log);
      return reply.code(204).send();
    });

    app.get<BoardParams>('/boards/:id/members', async (request): Promise<{ members: Member[] }> => {
      const { boardId } = await openBoard(request, anyMember);
      const members = await db.boardMember.findMany({
        where: { boardId },
        select: { role: true, user: { select: publicUser } },
        // The database orders roles as the schema lists them: owner, editor, viewer.
        orderBy: [{ role: 'asc' }, { user: { name: 'asc' } }, { userId: 'asc' }],
      });
      return { members };
    });

    app.post<BoardParams>('/boards/:id/share', async (request): Promise<Member> => {
      const { boardId, user: owner } = await openBoard(request, isOwner);
      const { email, role } = shareSchema.parse(request.body);
      const user = await db.user.findUnique({ where: { email }, select: publicUser });
      if (!user)
        throw new HttpError(404, 'user_not_found', 'Nobody has an account with this email.');
      if (user.id === owner.id) throw ownerIsFixed();
      await db.boardMember
        .upsert({
          where: { boardId_userId: { boardId, userId: user.id } },
          create: { boardId, userId: user.id, role },
          update: { role },
        })
        .catch(onDbError(FOREIGN_KEY_VIOLATION, boardNotFound()));
      publishAccessChange(deps, { boardId }, request.log);
      return { user, role };
    });

    app.delete<MemberParams>('/boards/:id/members/:userId', async (request, reply) => {
      const { boardId, user: owner } = await openBoard(request, isOwner);
      const userId = idSchema.parse(request.params.userId);
      if (userId === owner.id) throw ownerIsFixed();
      await db.boardMember.deleteMany({ where: { boardId, userId } });
      publishAccessChange(deps, { boardId }, request.log);
      return reply.code(204).send();
    });
  };
}
