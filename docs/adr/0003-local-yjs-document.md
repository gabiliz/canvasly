# 0003. Keep the board in a Yjs document from the start

- **Status:** Accepted
- **Date:** 2026-12-23

## Context

Milestone 2 needs undo and redo, and milestone 3 makes the board collaborative with Yjs. With several people, undo must only revert your own changes, which a list of past states cannot do. The spec asks for `Y.UndoManager`, which needs a Yjs document. A history of our own would be thrown away one milestone later.

## Decision

Store the elements in a Yjs document now, only in memory. There is no network, presence or saving until their milestones.

- Each element is a `Y.Map` with one entry per property, so two people can move and recolor the same element and keep both changes.
- Paint order is a number (`z`) on the element, with ties broken by id. A shared list would need moves, which Yjs lists do not have.
- **An attached arrow stores which element it points at**, and the scene computes where it ends. Moving an element never writes to its arrows, so there is nothing for two people to conflict over. The last position is stored too, for when the element is gone.
- Everything goes through `BoardDocument`. The rest of the app works with plain, immutable objects and does not import Yjs.

## Consequences

- Milestone 3 can connect a provider to the document without changing the tools.
- Saving a change costs more than with plain objects. Moving 5,000 elements at once takes about 30 ms on release, once per gesture. See [benchmarks.md](../benchmarks.md).
- Undo does not bring back the previous selection.
- Elements that arrive from other people must be validated with the schemas in `packages/shared`. Today only the clipboard brings in outside data, and it already is.
