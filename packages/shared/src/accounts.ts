import { z } from 'zod';

const id = z.uuid();
const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
/** One line of text. Control characters are invisible, and Postgres refuses the null one. */
const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^\P{Cc}*$/u, 'Control characters are not allowed.');
const name = line(60);
const title = line(120);

export const roleSchema = z.enum(['owner', 'editor', 'viewer']);
export type Role = z.infer<typeof roleSchema>;

/** Viewers receive everything and change nothing. */
export const canEdit = (role: Role): boolean => role !== 'viewer';

export const userSchema = z.object({ id, email: z.string(), name: z.string() });
export type User = z.infer<typeof userSchema>;

export const registerSchema = z.object({
  email,
  name,
  /** The upper limit keeps hashing a huge password from being an attack. */
  password: z.string().min(10).max(128),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({ email, password: z.string().min(1).max(128) });
export type LoginInput = z.infer<typeof loginSchema>;

/** `role` is the one of the user who asks. */
export const boardSchema = z.object({
  id,
  title: z.string(),
  role: roleSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Board = z.infer<typeof boardSchema>;
export const boardListSchema = z.object({ boards: z.array(boardSchema) });

export const memberSchema = z.object({ user: userSchema, role: roleSchema });
export type Member = z.infer<typeof memberSchema>;
export const memberListSchema = z.object({ members: z.array(memberSchema) });

export const boardInputSchema = z.object({ title });
export type BoardInput = z.infer<typeof boardInputSchema>;

/** There is one owner, who cannot be changed. Sharing again with someone changes their role. */
export const shareSchema = z.object({ email, role: z.enum(['editor', 'viewer']) });
export type ShareInput = z.infer<typeof shareSchema>;

export const errorCodeSchema = z.enum([
  'invalid_request',
  'invalid_credentials',
  'unauthenticated',
  'forbidden',
  'bad_origin',
  'not_found',
  'user_not_found',
  'email_taken',
  'rate_limited',
  'internal_error',
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const errorResponseSchema = z.object({
  error: errorCodeSchema,
  message: z.string(),
  details: z.array(z.string()).optional(),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
