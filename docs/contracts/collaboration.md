# Collaboration contract

What the web app and the API agree on. The schemas and constants are in `packages/shared` (`accounts.ts`, `realtime.ts`), and they win over this text.

## General

- The browser sees one origin: the web app proxies `/api` and `/ws` to the API.
- Writes and WebSocket upgrades need `Origin: PUBLIC_ORIGIN`, or get 403 `bad_origin`.
- Every error is an `ErrorResponse`. Someone else's board answers 404, so the API does not reveal that it exists. A member without permission gets 403 `forbidden`.

## Sign-in

Two cookies, both `HttpOnly`, `SameSite=Lax`, and `Secure` when `PUBLIC_ORIGIN` is https:

| Cookie             | Content                       | Lasts      | Path        |
| ------------------ | ----------------------------- | ---------- | ----------- |
| `canvasly_access`  | JWT with the user and session | 15 minutes | `/`         |
| `canvasly_refresh` | Opaque token, kept as a hash  | 30 days    | `/api/auth` |

A refresh replaces the refresh token. The previous one works for 30 more seconds, because two tabs can refresh at once. After that, using it again means it was stolen, so the session ends.

| Route                     | Body            | Answer     | Errors                    |
| ------------------------- | --------------- | ---------- | ------------------------- |
| `POST /api/auth/register` | `RegisterInput` | 201 `User` | 409 `email_taken`         |
| `POST /api/auth/login`    | `LoginInput`    | 200 `User` | 401 `invalid_credentials` |
| `POST /api/auth/refresh`  | –               | 200 `User` | 401 `unauthenticated`     |
| `POST /api/auth/logout`   | –               | 204        | –                         |
| `GET /api/auth/me`        | –               | 200 `User` | 401 `unauthenticated`     |

## Boards

All need a session (401 `unauthenticated`).

| Route                                    | Who    | Body         | Answer                             |
| ---------------------------------------- | ------ | ------------ | ---------------------------------- |
| `GET /api/boards`                        | anyone | –            | 200 `{ boards }`, latest first     |
| `POST /api/boards`                       | anyone | `BoardInput` | 201 `Board`                        |
| `GET /api/boards/:id`                    | member | –            | 200 `Board`                        |
| `PATCH /api/boards/:id`                  | editor | `BoardInput` | 200 `Board`                        |
| `DELETE /api/boards/:id`                 | owner  | –            | 204                                |
| `GET /api/boards/:id/members`            | member | –            | 200 `{ members }`, owner first     |
| `POST /api/boards/:id/share`             | owner  | `ShareInput` | 200 `Member`, 404 `user_not_found` |
| `DELETE /api/boards/:id/members/:userId` | owner  | –            | 204                                |

The owner cannot change or remove themselves (400 `invalid_request`). After a member or role changes, a board is deleted or a session ends, the API calls `publishAccessChange`.

## WebSocket: `/ws/boards/:id`

Binary messages. The first varint is `MESSAGE_SYNC` or `MESSAGE_AWARENESS`, and the rest is what `y-protocols` writes, as in `y-websocket`.

1. The client connects with its cookies. Without access, the server closes with a code from `CLOSE_CODES` before sending anything.
2. Both sides send sync step 1, and answer the other's with step 2. Either side can send step 1 again at any time, to ask for what it is missing. A client whose answer is over `MAX_MESSAGE_BYTES` sends it as several steps 2, and each one only depends on those before it. The server also sends the current awareness states.
3. Then updates and awareness flow both ways. The server relays to the other clients of the board, on every instance.

Rules:

- The server never applies or relays document changes from a viewer: not step 2, not updates. It answers their step 1. Viewers do send awareness.
- An awareness state must match `awarenessStateSchema`, its `user` must be the connection's user and its client id must not belong to another user. The same user can take over a client id from a new connection, because after a network failure the server may still have the old one. Anything else is dropped, so nobody can pretend to be someone else.
- When access changes, the server checks its open connections again: 4401 when the session ended, 4404 when access was removed, 4409 when the role changed.
- When a connection closes, the server removes its awareness states for everyone.
- The server does not look inside document updates. Clients must ignore elements that do not match `elementSchema`, and settings of the board that do not match `boardSettingsSchema`.
