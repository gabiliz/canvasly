# 02 — Canvasly: Real-Time Collaborative Whiteboard

> A multiplayer infinite whiteboard: draw shapes, sticky notes and arrows together in real time, with live cursors, offline editing and conflict-free merging.

## Goal

Demonstrate high-performance rendering, real-time collaboration with CRDTs, and complex interaction state — areas that clearly separate senior frontend engineers.

## Stack

| Layer     | Choice                                                                                       |
| --------- | -------------------------------------------------------------------------------------------- |
| Frontend  | React 19, TypeScript, Vite, Zustand (UI state), Yjs (document state), `@gabiliz/forge-react` |
| Rendering | HTML Canvas 2D (+ OffscreenCanvas in a Web Worker)                                           |
| Realtime  | Yjs + y-protocols over WebSocket, y-indexeddb for offline                                    |
| Backend   | Fastify, `@fastify/websocket`, Redis (pub/sub), Postgres + Prisma                            |
| Auth      | JWT (access + refresh in httpOnly cookie)                                                    |
| Testing   | Vitest, Playwright (multi-browser-context collaboration tests)                               |

## Architecture

```
Browser A ─┐                          ┌─ Fastify instance 1 ─┐
Browser B ─┼── WebSocket (y-protocol) ┤                      ├── Redis pub/sub
Browser C ─┘                          └─ Fastify instance 2 ─┘
                                               │
                                          Postgres (snapshots + metadata)
```

- The server is a relay + persistence layer; it does not resolve conflicts (the CRDT does).
- Redis pub/sub lets clients on different server instances share a room.
- Periodic snapshot: encode Yjs state → store binary in Postgres; compact update log.

## Frontend scope (advanced)

### Rendering engine

- Infinite canvas with pan (space+drag, trackpad) and zoom (pinch, ctrl+wheel) around the cursor.
- Camera/viewport math in a pure, unit-tested module (screen ↔ world coordinates).
- **Viewport culling** — only draw elements intersecting the viewport.
- **Spatial index** (R-tree via `rbush`) for hit-testing and box selection.
- Dirty-rect rendering or layered canvases (static layer vs interaction layer).
- Target: **60 FPS with 5,000 elements**; document the benchmark.
- Move rendering to a Worker with `OffscreenCanvas` (milestone 4), compare results.

### Tools & interactions

- Select (click, shift-click, marquee), move, resize with handles, rotate.
- Rectangle, ellipse, arrow (snaps/binds to shapes), freehand (perfect-freehand), text, sticky note.
- Snapping guides and grid.
- Interaction state modeled as a **finite state machine** (idle → dragging → resizing…). XState or a typed reducer.
- Keyboard shortcuts + command palette (⌘K).
- Per-user **undo/redo** with `Y.UndoManager` (only undoes your own changes).
- Copy/paste between boards, export PNG/SVG.

### Collaboration

- Live cursors with names/colors (Yjs awareness), throttled.
- Presence list ("3 people here"), follow-a-user mode.
- Offline editing with y-indexeddb; reconnection with exponential backoff; connection status indicator.

### Accessibility

- Canvas is not accessible by default: maintain a parallel, visually hidden DOM list of elements for screen readers, with keyboard selection and moving (arrow keys).

## Backend scope (Fastify)

- REST:
  - `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`
  - `GET/POST /boards`, `GET/PATCH/DELETE /boards/:id`
  - `POST /boards/:id/share` (roles: owner, editor, viewer)
- WebSocket: `/ws/boards/:id` — auth on upgrade, role checks (viewers receive but cannot send updates).
- Redis pub/sub fan-out across instances; run 2 instances in docker-compose to prove it.
- Snapshot job every N updates or M seconds; load = snapshot + pending updates.
- Rate limiting on WS messages; max message size.

### Data model

- `User(id, email, passwordHash, name)`
- `Board(id, title, ownerId, createdAt, updatedAt)`
- `BoardMember(boardId, userId, role)`
- `BoardSnapshot(boardId, state BYTEA, version, createdAt)`

## Quality & metrics to capture

- FPS + frame time with 1k / 5k / 10k elements, main thread vs OffscreenCanvas.
- Sync latency between two clients (p50/p95).
- Playwright test: two browser contexts editing the same board converge to the same state.

## Milestones

1. **Canvas engine** — camera math, shapes, culling, R-tree hit testing. _Post: "Building an infinite canvas: the math behind zoom-to-cursor."_
2. **Interactions** — selection, transforms, state machine, undo/redo, shortcuts. _Post: modeling UI interactions as state machines._
3. **Collaboration** — Yjs, Fastify WS, Redis, awareness/cursors, auth & roles. _Post: CRDT vs OT (diagram)._
4. **Performance** — OffscreenCanvas worker, profiling, benchmarks. _Post: before/after FPS chart._
5. **Polish** — offline mode, export, accessibility layer, deploy. _Post: demo GIF + lessons learned._
6. **Look** — colors and line styles, a highlighter, curved arrows, code blocks with syntax colors, and a look for the whole board: hand-drawn or clean, corners, font, background and grid. Without images, which need file storage.

## Stretch goals

- Comments pinned to the canvas.
- Board version history with time-travel slider.
- WebRTC peer-to-peer mode.

## Definition of done

- Deployed demo where two browser windows can collaborate.
- README with architecture diagram, FPS benchmark table, sync-latency numbers.
- ADRs: CRDT choice, Canvas vs SVG vs WebGL, scaling WebSockets with Redis.
