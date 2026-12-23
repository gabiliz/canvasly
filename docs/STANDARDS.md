# Portfolio Roadmap — Advanced Frontend, Fullstack TypeScript

Six fullstack projects, frontend-heavy, built to demonstrate senior-level frontend engineering while practicing Node.js backend development.

## Order

| #   | Project                                           | Frontend                           | Backend              | Est. duration | Spec                                 |
| --- | ------------------------------------------------- | ---------------------------------- | -------------------- | ------------- | ------------------------------------ |
| 01  | **Forge UI** — Design system + Token Studio       | React + Vite (lib), Next.js (docs) | Fastify REST         | 5 weeks       | [01-forge-ui.md](01-forge-ui.md)     |
| 02  | **Canvasly** — Real-time collaborative whiteboard | React + Vite                       | Fastify + WebSockets | 5 weeks       | [02-canvasly.md](02-canvasly.md)     |
| 03  | **Logscope** — Log & metrics explorer             | React + Vite                       | NestJS + GraphQL     | 5 weeks       | [03-logscope.md](03-logscope.md)     |
| 04  | **Flowboard** — Offline-first project manager     | React + Vite (PWA)                 | NestJS REST          | 5 weeks       | [04-flowboard.md](04-flowboard.md)   |
| 05  | **Storefront** — High-performance e-commerce      | Next.js (App Router)               | NestJS + GraphQL     | 6 weeks       | [05-storefront.md](05-storefront.md) |
| 06  | **Clipcraft** — In-browser video editor           | React + Vite                       | Fastify + BullMQ     | 6 weeks       | [06-clipcraft.md](06-clipcraft.md)   |

Total: ~32 weeks → ~32 weekly LinkedIn posts.

**Why this order:** Forge UI comes first because every later project consumes it from npm. Projects then grow in complexity: real-time → data-heavy → offline sync → SSR/caching → media processing.

## Shared standards (apply to every project)

### Language & tooling

- 100% English: code, comments, commits, README, docs, ADRs, issues.
- TypeScript `strict: true` everywhere. No `any` without a comment explaining why.
- Node.js LTS, pnpm workspaces, Turborepo.
- Biome for linting and formatting (single root `biome.json`, no ESLint/Prettier), Husky + lint-staged running `biome check --write`, Conventional Commits.

### Monorepo layout

```
apps/
  web/          # React frontend
  api/          # Node.js backend
packages/
  shared/       # Zod schemas, shared types, constants
  config/       # shared tsconfig presets (Biome config lives in root biome.json)
docs/
  adr/          # Architecture Decision Records (0001-*.md)
  architecture.md
.github/workflows/
docker-compose.yml   # Postgres, Redis, etc.
```

### Quality bar

- **Validation:** Zod schemas in `packages/shared`, used by both frontend and backend.
- **Tests:** Vitest + Testing Library (unit/component), MSW (API mocks), Playwright (E2E). Backend: Vitest/Jest + Supertest or `inject`, Testcontainers for DB.
- **CI:** `biome ci`, typecheck, test, build on every PR. Preview deploys.
- **Accessibility:** keyboard navigable, axe checks in tests, visible focus states.
- **Performance:** measured, not guessed. Every performance claim in the README has a number.
- **Observability:** Sentry (frontend), pino logs + OpenTelemetry (backend).
- **Security:** env validation at boot, rate limiting, helmet/CORS, no secrets in repo.

### README template (every repo)

1. Title + one-line pitch + demo GIF
2. Live demo link
3. Features
4. Architecture diagram
5. Tech stack (with _why_ for each major choice)
6. Technical highlights / hard problems solved
7. Performance & accessibility numbers
8. Getting started (`pnpm i && docker compose up -d && pnpm dev`)
9. Testing
10. ADR index
11. Roadmap / what I'd do next

### Working with Claude Code

For each project:

1. Create the repo folder and copy the spec into it as `docs/SPEC.md`.
2. Ask Claude Code to create a `CLAUDE.md` from the spec (stack, conventions, commands).
3. Work milestone by milestone — one milestone ≈ one week ≈ one LinkedIn post.
4. Write an ADR whenever you make a non-obvious decision; ADRs become post material.
5. Save before/after metrics as you go (screenshots, Lighthouse reports, profiler traces).
