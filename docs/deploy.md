# Deploy

The public demo, https://canvasly-bkcn.onrender.com, runs on the free plans of [Render](https://render.com) (application and Redis) and [Neon](https://neon.com) (Postgres). [ADR 0010](adr/0010-one-image-on-render-and-neon.md) explains why. `render.yaml` describes everything on Render, so the only thing to enter is the address of the database.

## The first time

1. **Create the database.** In Neon, create a project in **AWS US East 1 (N. Virginia)**, the same place as the application. In **Connect**, turn **Connection pooling** off and copy the address. Migrations need a direct connection, and one server does not need a pool in front of the database.
2. **Create the services.** In Render, choose **New > Blueprint**, connect this repository and keep `render.yaml` as the path. When it asks for `DATABASE_URL`, paste the address from Neon. Render generates `JWT_SECRET` and connects Redis by itself.
3. **Wait for the first deploy.** It builds the image and creates the tables. The address is at the top of the `canvasly` service.
4. **Try it.** Open the address in two browsers, create an account in each, share a board and draw.
5. **Check the rate limits**, as below.

After that, every change on `main` that passes CI is deployed. Render keeps the previous version running until the new one answers on `/health`.

## Check the rate limits

They count by the address of the visitor, which the proxies in front of the server write in a header. `TRUST_PROXY_HOPS` says how many of those proxies to believe. Too low, and visitors share a limit. Too high, and anyone can invent an address and avoid the limits. Render does not document how many there are, so we measured: with 1 the count jumped between the addresses of its proxies, and with 3 it follows one visitor and ignores invented addresses. If Render changes something, check again:

```bash
curl -s -o /dev/null -D - https://<address>/api/auth/me | grep -i x-ratelimit-remaining
curl -s -o /dev/null -D - -H 'X-Forwarded-For: 203.0.113.9' https://<address>/api/auth/me | grep -i x-ratelimit-remaining
```

- **The second number must go on from the first.** If it starts again near 300, the server believed the invented address: use a lower value.
- **From another network, such as a phone, it must start again near 300.** If it goes on from the first, use a value one higher, and do both checks again.

## Limits of the free plans

- **It sleeps after 15 minutes without traffic.** The next visitor waits for Render to start it, which includes up to about 20 seconds of our own code ([ADR 0010](adr/0010-one-image-on-render-and-neon.md)).
- **It has 0.1 CPU.** In a local simulation, five people drawing at the same time worked well (p95 of 0.23 s for an edit). With twenty people the delay was several seconds.
- **Neon also sleeps, and has a monthly limit of compute time.** An open board keeps it awake, because the server checks every minute who still has access.

The next plan of Render has 0.5 CPU and does not sleep. Change `plan` in `render.yaml`.

- **The code of a connection that is refused at once does not arrive.** Without a session, the server closes the WebSocket with 4401. Through Render, the browser only sees it end about 20 seconds later, with 1006. We do not know why. The app checks the session before it connects, so it does not depend on this code.

## Somewhere else

The image has everything except Postgres and Redis, and runs on ARM and x86:

```bash
docker build -f apps/api/Dockerfile -t canvasly .
```

Run `node_modules/.bin/prisma migrate deploy` in it before each new version, and then start it without a command. `apps/api/src/config.ts` lists the variables. It needs a proxy with HTTPS in front that also passes WebSockets.
