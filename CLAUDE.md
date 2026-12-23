# CLAUDE.md

Canvasly is a real-time collaborative whiteboard. `docs/SPEC.md` has the scope and milestones, and `docs/STANDARDS.md` the standards shared with other projects. Where they disagree with the code or this file, the repo wins.

## Working here

- Write everything in the repo in English, even when the conversation is in another language, because this is a public portfolio project.
- Work one milestone at a time. Add a dependency from the spec only when the code that uses it arrives.
- Before calling a task done, run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build`.
- Write an ADR in `docs/adr/` for a decision a future reader would question (Status / Date / Context / Decision / Consequences).
- Performance claims need a measured number.

## Things that surprise

- The UI library is `@gabiliz/forge-react` from npm. Its source is a separate repo (forge-ui): fix component bugs there, not with workarounds here.
- `apps/api` and `packages/shared` run on Node's type stripping, with no compiled output: relative imports end in `.ts`, and enums, namespaces and parameter properties don't work.
- The ports (web 5174, API 4100, Postgres 5434, Redis 6380) avoid Forge UI's, so both projects can run at once.
- `/health` is liveness only. Don't add Postgres or Redis checks to it: an outage there would make the host restart healthy servers.
- The server relays and stores Yjs updates. Conflict resolution belongs to the CRDT, never to the server.
