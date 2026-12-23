# The API, and the migrations with another command. Build it from the root of the repository.
FROM node:24-slim

# For the schema engine of Prisma, which only the migrations use.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
RUN corepack enable

WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/config/package.json packages/config/
COPY packages/shared/package.json packages/shared/
# Without scripts, because the only one is `prepare`, for git hooks.
RUN pnpm install --frozen-lockfile --prod --ignore-scripts --filter "@canvasly/api..." \
  && rm -rf "$(pnpm store path)"

COPY packages packages
COPY apps/api apps/api
WORKDIR /app/apps/api
RUN pnpm exec prisma generate

ENV NODE_ENV=production HOST=0.0.0.0 PORT=4100
EXPOSE 4100
USER node
HEALTHCHECK --interval=10s --timeout=2s --start-period=30s --start-interval=1s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:4100/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Node itself, and not a package manager, so that it gets SIGTERM and stores what is pending.
CMD ["node", "src/server.ts"]
