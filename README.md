# Canvasly

A real-time collaborative whiteboard: an infinite canvas with live cursors, offline editing and conflict-free merging.

> Early stage: the project setup is ready and the canvas engine comes next. See [docs/SPEC.md](docs/SPEC.md) for the scope and milestones.

## Getting started

Needs Node.js 24, pnpm and Docker.

```bash
pnpm install
docker compose up -d --wait
pnpm dev
```

- Web: http://localhost:5174
- API: http://localhost:4100/health

The defaults work without an `.env` file. To change them, copy `apps/api/.env.example` to `apps/api/.env`.

## Checks

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

## License

[MIT](LICENSE)
