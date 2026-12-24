# The whole application: the API, which also serves the web app, and the migrations with another
# command. Build it from the root of the repository.
FROM node:24-slim AS base
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/
COPY packages/shared/package.json packages/shared/

FROM base AS web
COPY apps/web/package.json apps/web/
# Without scripts, because the only one is `prepare`, for git hooks.
RUN pnpm install --frozen-lockfile --ignore-scripts --filter "@canvasly/web..."
COPY packages packages
COPY apps/web apps/web
RUN pnpm --filter @canvasly/web build
# Compressed once here, and not by the server for each visitor.
RUN find apps/web/dist -type f \( -name '*.js' -o -name '*.css' -o -name '*.html' -o -name '*.svg' \) \
  -exec gzip -9 --keep {} +

FROM base
# For the schema engine of Prisma, which only the migrations use.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --prod --ignore-scripts --filter "@canvasly/api..." \
  && rm -rf "$(pnpm store path)"

COPY packages packages
COPY apps/api apps/api
COPY --from=web /app/apps/web/dist web
WORKDIR /app/apps/api
RUN pnpm exec prisma generate
# Loading the code once keeps it compiled in the image, so the server starts with less work. As the
# user of the server, because Node keeps a cache for each user.
ENV NODE_COMPILE_CACHE=/app/.compile-cache
RUN install -d -o node "$NODE_COMPILE_CACHE"
USER node
RUN node --input-type=module -e "await import('./src/app.ts'); await import('./src/db.ts')"

ENV NODE_ENV=production HOST=0.0.0.0 PORT=4100 WEB_ROOT=/app/web
EXPOSE 4100
HEALTHCHECK --interval=10s --timeout=2s --start-period=30s --start-interval=1s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Node itself, and not a package manager, so that it gets SIGTERM and stores what is pending.
CMD ["node", "src/server.ts"]
