import { Prisma } from '../../generated/prisma/client.ts';
import type { HttpError } from '../errors.ts';

export const UNIQUE_VIOLATION = 'P2002';
export const FOREIGN_KEY_VIOLATION = 'P2003';
export const ROW_NOT_FOUND = 'P2025';

/**
 * For `.catch()`: answers `replacement` when the database refused with that Prisma code. Letting the
 * database decide is what makes this safe when two requests race; checking first is not.
 */
export const onDbError =
  (code: string, replacement: HttpError) =>
  (error: unknown): never => {
    const matches = error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;
    throw matches ? replacement : error;
  };
