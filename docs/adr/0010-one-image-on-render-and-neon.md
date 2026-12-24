# 0010. Deploy one image, on Render and Neon

- **Status:** Accepted
- **Date:** 2026-12-24

## Context

The public demo should cost nothing and need little care. The application has four needs that rule out many hosts:

- **A process that stays up**, for WebSockets and for the boards in memory.
- **One origin** for the pages and the API, because the cookies are `SameSite=Lax` and the server checks the origin ([ADR 0004](0004-sessions-and-cookies.md)).
- **Postgres that lasts.** The free one of Render expires after 30 days.
- **Redis**, only to pass messages on ([ADR 0005](0005-scaling-websockets-with-redis.md)), so it can lose its data.

## Decision

**Build one image, where the API also serves the web app.** The alternative was a separate host for the static files that forwards `/api` and `/ws`. That is one more thing to configure and one more proxy for every message. Files with a hash in the name are kept by browsers for a year, and are compressed when the image is built.

**Run it on the free plan of Render, with the database on Neon.** Both are in Virginia. A virtual machine, such as the free one of Oracle, has far more memory and CPU, but then updates, HTTPS and backups are up to us. The same image runs there if we move.

**Run the migrations when the server starts, and only if one is missing.** The free plan has no separate step for them, and starts the server again after each sleep. We simulated it with 0.1 CPU and 512 MB on an M2 Pro:

| Start                                                                |       Time |
| -------------------------------------------------------------------- | ---------: |
| Migration command every time                                         |       52 s |
| Only if one is missing, and with the compiled code kept in the image | 16 to 19 s |

## Consequences

- **The first visitor after a quiet time waits**, because the server was asleep. The time above adds to what Render needs.
- **Migrations must work with the previous version of the code**, which keeps running until the new one is ready.
- **The end-to-end tests use the same image** that is deployed, including its security headers.
- **There is one instance**, so Redis has nobody to pass messages to except during a deploy, when two versions run at once.
