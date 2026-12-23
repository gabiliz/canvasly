# 0004. Sign in with a short access token and a rotating refresh token, both in cookies

- **Status:** Accepted
- **Date:** 2026-12-23

## Context

The REST routes and the WebSocket, on every instance, need to know who is asking. A browser cannot add headers to a WebSocket, but it does send cookies, and the web app proxies `/api` and `/ws`, so everything is on one origin. People should stay signed in for weeks, and signing out or a stolen token must end the access at once.

## Decision

- **Access token:** a JWT with the user and the session, valid for 15 minutes. Any instance can check the signature, so forged and expired tokens are refused before touching the database.
- **The session is a database row**, and REST requests also check that it still exists. The signature alone would keep a signed-out session working for up to 15 minutes. These routes query Postgres anyway, and this is one more lookup by primary key.
- **Refresh token:** `<session id>.<256 random bits>`, sent only to `/api/auth`. The database keeps the SHA-256 of the secret. A slow hash such as argon2 protects guessable passwords, and this cannot be guessed.
- **Every refresh replaces the token**, with one conditional `UPDATE`, so only one of two simultaneous requests can do it. For 30 seconds the previous token still gives a new access token, but not another refresh token: the browser already has it from the request that won.
- **Any other token for an existing session ends it.** Either the browser or a thief is using an old copy, and we cannot tell which.
- Both cookies are `HttpOnly`, `SameSite=Lax` and, over https, `Secure`. Writes and WebSockets must also have the right `Origin`.

We did not choose:

- **A JWT as refresh token.** Rotation, reuse detection and signing out need a row in the database anyway. With the row, a signature adds nothing but a second place to keep the expiry.
- **Tokens in `localStorage`.** Any script on the page could read and send them elsewhere, and one bad dependency is enough. A script can still make requests with our cookies while the page is open, but it cannot take them away. `localStorage` also does not work for the WebSocket without putting the token in the URL, where logs keep it.

## Consequences

- Signing out and stolen tokens take effect on the next request, and open WebSockets are told through Redis.
- Theft is noticed only when both copies are used. A thief whose victim never comes back keeps the session, because each refresh extends it by 30 days.
- If the answer to a refresh is lost, the browser keeps the old token, and after 30 seconds its next refresh signs the person out. The same happens to a request delayed until the token was replaced twice. They only need to sign in again.
- Sessions that expire without being used stay in the table. They are useless but take space, so a cleanup job will be needed at some point.
- Changing `JWT_SECRET` does not sign anyone out: the next refresh gives a new access token.
