# Canvasly

A real-time collaborative whiteboard: an infinite canvas with live cursors, offline editing and conflict-free merging.

> In progress: the canvas engine is ready and shows a demo scene. Selecting and creating elements come next. See [docs/SPEC.md](docs/SPEC.md) for the scope and milestones.

## Moving around

- **Pan:** scroll, or hold space and drag, or drag with the middle button.
- **Zoom around the cursor:** pinch on a trackpad, or hold ctrl/⌘ and scroll.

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

`pnpm bench` measures rendering in Chrome. The latest numbers are in [docs/benchmarks.md](docs/benchmarks.md).

## Decisions

- [0001. Render the board with Canvas 2D](docs/adr/0001-canvas-2d-rendering.md)

## License

[MIT](LICENSE)
