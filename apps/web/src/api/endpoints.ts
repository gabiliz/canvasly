import {
  type BoardInput,
  boardListSchema,
  boardSchema,
  type LoginInput,
  memberListSchema,
  memberSchema,
  type RegisterInput,
  type ShareInput,
  userSchema,
} from '@canvasly/shared';
import { z } from 'zod';
import { request } from './client.ts';

const nothing = z.undefined();
// The id can come from the address bar.
const boardPath = (id: string) => `/boards/${encodeURIComponent(id)}`;

export const register = (body: RegisterInput) =>
  request('POST', '/auth/register', { answer: userSchema, body });
export const login = (body: LoginInput) =>
  request('POST', '/auth/login', { answer: userSchema, body });
export const logout = () => request('POST', '/auth/logout', { answer: nothing });
export const getMe = (signal: AbortSignal) =>
  request('GET', '/auth/me', { answer: userSchema, signal });

export const getBoards = async (signal: AbortSignal) =>
  (await request('GET', '/boards', { answer: boardListSchema, signal })).boards;
export const createBoard = (body: BoardInput) =>
  request('POST', '/boards', { answer: boardSchema, body });
export const getBoard = (id: string, signal: AbortSignal) =>
  request('GET', boardPath(id), { answer: boardSchema, signal });
export const renameBoard = (id: string, body: BoardInput) =>
  request('PATCH', boardPath(id), { answer: boardSchema, body });
export const deleteBoard = (id: string) => request('DELETE', boardPath(id), { answer: nothing });

export const getMembers = async (id: string, signal: AbortSignal) =>
  (await request('GET', `${boardPath(id)}/members`, { answer: memberListSchema, signal })).members;
export const shareBoard = (id: string, body: ShareInput) =>
  request('POST', `${boardPath(id)}/share`, { answer: memberSchema, body });
export const removeMember = (id: string, userId: string) =>
  request('DELETE', `${boardPath(id)}/members/${userId}`, { answer: nothing });
