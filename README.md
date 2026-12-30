# Canvasly

A real-time collaborative whiteboard: an infinite canvas with live cursors, offline editing and conflict-free merging.

**[Open the demo](https://canvasly-bkcn.onrender.com/demo)**, without an account, or [create one](https://canvasly-bkcn.onrender.com) to draw with someone else. It runs on free plans and sleeps when nobody uses it, so the first visit can take a minute or more.

## What works now

- **Drawing:** shapes, lines and arrows that curve or turn at right angles ([how it works](docs/adr/0019-arrows-with-right-angles.md)) and stay attached, with a head of your choice at each end, a pen and a highlighter, text, notes and code blocks with syntax colors, with snapping, undo and a command palette. Shapes, lines and arrows can have text: a shape grows to fit it, and a line stops around it ([how it works](docs/adr/0018-text-in-shapes-and-on-arrows.md)). Anything can be see-through ([how it works](docs/adr/0013-see-through-elements.md)). On a touch screen, two fingers zoom and move the board, and never leave a stroke behind. A worker draws the board at 120 FPS with 5,000 elements in view, on a 120 Hz screen, and leaves the main thread almost free ([benchmarks](docs/benchmarks.md)).
- **Six looks for the board:** Studio, Notebook, Cutting mat, Blueprint, Chalkboard and Stickers. One click changes the lines, corners, font, paper, grid and colors for everyone, and undo takes it back in one step. Colors that someone chose stay ([how it works](docs/adr/0015-looks-and-default-colors.md)). Each part can also be changed on its own, with four fonts, a grid of dots, lines or ruled paper, and any color.
- **Order on a busy board:** groups, layers, alignment, even spacing, and locks that prevent accidents ([how groups and locks work](docs/adr/0014-groups-and-locks.md)). Frames have a name, take what is inside along, and can be exported alone ([how it works](docs/adr/0020-who-is-in-a-frame.md)).
- **Together:** accounts, boards shared by email with an editor or viewer role, live cursors, a list of who is here, and following someone. A laser pointer shows everyone a trail that goes away after a second and is never saved ([how it works](docs/adr/0017-laser-in-presence.md)).
- **Bad connections:** you can keep drawing while disconnected, and the changes merge when you are back. They are saved on your device, so you can also close the tab and open the board again later. Opening the app itself still needs a connection.
- **Without a mouse or a screen:** a list that screen readers can read has every element, and the keyboard is enough to add, select, move, edit and delete. Only freehand drawing needs a pointer. It is tested with axe and real key presses, but not yet with a real screen reader.
- **Export:** the selection, or the whole board, as PNG or SVG from the command palette, or copied as an image.
- **Find and keep:** find text in notes, texts, code, shapes and arrows, without caring about case or accents. A board can be saved as a file, and a file can be opened on any board, which adds to it and never removes anything.
- **Several servers:** people connected to different API instances share a board through Redis. An edit takes 9.7 ms (p50) and 15.6 ms (p95) to reach the other person, with everything on one computer ([how it was measured](docs/benchmarks.md#sync-latency-between-two-people)).

## How it works

```mermaid
flowchart LR
  A[Ana's browser] -- WebSocket --> I1[API instance 1]
  B[Bruno's browser] -- WebSocket --> I2[API instance 2]
  I1 <-- pub/sub --> R[(Redis)]
  I2 <-- pub/sub --> R
  I1 -- updates and snapshots --> D[(Postgres)]
  I2 -- updates and snapshots --> D
```

Each browser has the whole board as a CRDT, draws it in a worker, and keeps a copy on disk. The API checks who may edit, and relays and stores the changes without merging them. [docs/architecture.md](docs/architecture.md) explains how an edit travels and what happens when something fails.

## Performance

Everything in view while panning and zooming, in Chrome on an Apple M2 Pro with a 120 Hz screen:

| Elements | FPS, drawing in a worker | FPS, on the main thread | Main thread busy per frame, with the worker |
| -------: | -----------------------: | ----------------------: | ------------------------------------------: |
|    1,000 |                      120 |                     119 |                                    < 0.1 ms |
|    5,000 |                      120 |                     119 |                                    < 0.1 ms |
|   10,000 |                      120 |                     119 |                                    < 0.1 ms |
|   20,000 |                       63 |                      74 |                                    < 0.1 ms |

An edit reaches the other person in 9.7 ms (p50) and 15.6 ms (p95), through two API instances on one computer. [docs/benchmarks.md](docs/benchmarks.md) has every number and how to repeat them.

## Using the board

| Action                        | How                                                          |
| ----------------------------- | ------------------------------------------------------------ |
| Pan                           | Scroll, space + drag, or drag with the middle button         |
| Zoom around the cursor        | Pinch on a trackpad, or ctrl/⌘ + scroll                      |
| Zoom, pan on a touch screen   | Two fingers. One finger uses the current tool                |
| Pick a tool                   | V, R, D, O, A, L, P, H, T, S, C, E, K (hover for the name)   |
| Curve an arrow                | Select it and drag a small dot, which splits it in two parts |
| Give an arrow right angles    | Select it, then Right angles under Curve                     |
| Remove a point of an arrow    | Double-click it, or click it and press Delete                |
| Color, line, heads, text size | The Style panel, for the selection or the current tool       |
| Opacity, language of code     | The Style panel too                                          |
| Look of the board             | Board style, in the top right corner                         |
| Show or hide the grid         | G, or the button at the bottom                               |
| Erase                         | E, then drag over it. Escape brings everything back          |
| Point while you talk          | K, then drag. The trail goes away after a second             |
| Select several                | Shift + click, or drag around them                           |
| Keep proportions, turn by 15° | Hold shift while resizing or rotating                        |
| Turn snapping off             | Hold ctrl/⌘ while dragging                                   |
| Write in a shape or an arrow  | Double-click it, or select it and press Enter                |
| Edit a text or a note         | Double-click, or Enter                                       |
| Add without a pointer         | Pick a tool, then Enter                                      |
| Move the selection            | Arrow keys, with shift for bigger steps                      |
| Order, align, space evenly    | Arrange, or ] and [ for the front and the back               |
| Draw a frame                  | F, then drag around what goes in it                          |
| Group, ungroup                | Ctrl/⌘ + G, with shift to ungroup                            |
| Lock, unlock                  | Ctrl/⌘ + shift + L                                           |
| Go through the elements       | Tab to the list, then arrow keys. Alt + arrow keys move      |
| Tools on a small screen       | The ones that do not fit are under “More tools”              |
| Find text                     | Ctrl/⌘ + F, then Enter, or shift + Enter to go back          |
| Save or open a file           | ⌘K or Ctrl+K, then “Save as a file” or “Open a file”         |
| Every other command, export   | ⌘K or Ctrl+K                                                 |

Copy and paste also work between boards. The demo needs no account: open `/demo`, or `/demo?elements=5000` to start with that many elements.

## Getting started

Needs Node.js 24, pnpm and Docker.

```bash
pnpm install
docker compose up -d --wait
pnpm dev
```

- Web: http://localhost:5174
- API: http://localhost:4100/health

Postgres and Redis must be running before `pnpm dev`, which also applies the database migrations. The defaults work without an `.env` file. To change them, copy `apps/api/.env.example` to `apps/api/.env`.

### Two API instances

This starts two instances in Docker, on ports 4101 and 4102, with the same Postgres and Redis:

```bash
docker compose --profile instances up -d --build --wait
```

Each one also serves the web app. Open http://localhost:4101 and http://localhost:4102 in two different browsers, or one of them in a private window, because the ports of `localhost` share their cookies. To stop only the instances, run `docker compose stop api-1 api-2`.

## Checks

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm e2e
```

`pnpm test` and `pnpm e2e` need Docker, and use containers of their own. `pnpm e2e` tests the built app in Chromium with two API instances, and stops and kills services on the way. The first time, install the browser with `pnpm --filter @canvasly/e2e exec playwright install --only-shell chromium`.

`pnpm bench` measures rendering in Chrome, and `pnpm bench:latency` the time between two people. The latest numbers are in [docs/benchmarks.md](docs/benchmarks.md).

## Decisions

- [0001. Render the board with Canvas 2D](docs/adr/0001-canvas-2d-rendering.md)
- [0002. Model interactions as a state machine](docs/adr/0002-interaction-state-machine.md)
- [0003. Keep the board in a Yjs document from the start](docs/adr/0003-local-yjs-document.md)
- [0004. Sign in with a short access token and a rotating refresh token, both in cookies](docs/adr/0004-sessions-and-cookies.md)
- [0005. Share boards between instances with Redis pub/sub](docs/adr/0005-scaling-websockets-with-redis.md)
- [0006. Merge concurrent edits with a CRDT, using Yjs](docs/adr/0006-crdt-with-yjs.md)
- [0007. Draw the board in a worker](docs/adr/0007-draw-in-a-worker.md)
- [0008. Keep offline edits on disk](docs/adr/0008-offline-edits-on-disk.md)
- [0009. Hash passwords at the minimum OWASP recommends](docs/adr/0009-password-hashing-cost.md)
- [0010. Deploy one image, on Render and Neon](docs/adr/0010-one-image-on-render-and-neon.md)
- [0011. The look of a board is part of the board](docs/adr/0011-board-look.md)
- [0012. An arrow passes through points](docs/adr/0012-arrow-points.md)
- [0013. A see-through element blends as a whole](docs/adr/0013-see-through-elements.md)
- [0014. Groups and locks are fields of each element](docs/adr/0014-groups-and-locks.md)
- [0015. A look changes only the colors that nobody chose](docs/adr/0015-looks-and-default-colors.md)
- [0016. Undo fills in what Yjs would leave missing](docs/adr/0016-undo-fills-in-what-is-missing.md)
- [0017. Send the laser pointer as presence](docs/adr/0017-laser-in-presence.md)
- [0018. Text belongs to its shape or arrow](docs/adr/0018-text-in-shapes-and-on-arrows.md)
- [0019. Work out the path of an arrow with right angles](docs/adr/0019-arrows-with-right-angles.md)
- [0020. Each element says which frame it is in](docs/adr/0020-who-is-in-a-frame.md)

## License

[MIT](LICENSE)
