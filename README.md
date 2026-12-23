# Canvasly

A real-time collaborative whiteboard: an infinite canvas with live cursors, offline editing and conflict-free merging.

> In progress: you can draw and edit on a board, in one browser. Nothing is saved yet, so reloading starts over. Real-time collaboration comes next. See [docs/SPEC.md](docs/SPEC.md) for the scope and milestones.

## Using the board

| Action                        | How                                                        |
| ----------------------------- | ---------------------------------------------------------- |
| Pan                           | Scroll, space + drag, or drag with the middle button       |
| Zoom around the cursor        | Pinch on a trackpad, or ctrl/⌘ + scroll                    |
| Pick a tool                   | V, R, O, A, P, T, S (hover over the toolbar for the names) |
| Select several                | Shift + click, or drag around them                         |
| Keep proportions, turn by 15° | Hold shift while resizing or rotating                      |
| Turn snapping off             | Hold ctrl/⌘ while dragging                                 |
| Edit a text or a note         | Double-click, or Enter                                     |
| Every other command           | ⌘K or Ctrl+K                                               |

Copy and paste also work between boards. Add `?demo=5000` to the address to start with that many elements.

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
- [0002. Model interactions as a state machine](docs/adr/0002-interaction-state-machine.md)
- [0003. Keep the board in a Yjs document from the start](docs/adr/0003-local-yjs-document.md)

## License

[MIT](LICENSE)
