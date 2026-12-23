# 0006. Merge concurrent edits with a CRDT, using Yjs

- **Status:** Accepted
- **Date:** 2026-12-23

## Context

Several people change the same board at once, on connections that are slow or gone for a while. Everyone has to end up with the same board, without waiting for the server before showing their own changes. Two families of algorithms do this:

- **Operational transformation (OT)** sends operations and rewrites each one to account for the others that happened before it. In its common form a central server puts the operations in order, so the server has to understand the document. Every pair of operation types needs a transformation that is correct in all cases.
- **CRDTs** give the data itself a merge that does not depend on the order in which changes arrive or on how often. No one has to be in charge. The price is metadata: the document keeps an identifier for each change, and a trace of what was deleted.

A whiteboard is mostly independent objects with properties. It has little long shared text, which is where OT has been used the most. The spec also asks for offline editing, for several server instances behind Redis and for undo per user.

The remaining option was to write a last-writer-wins register per property ourselves, which is a small CRDT.

## Decision

Use a CRDT, with **Yjs**:

- It has the map type we need, so two people can change different properties of one element and keep both changes (ADR 0003).
- `Y.UndoManager` undoes only one user's changes. This is the hardest part to write ourselves.
- `y-protocols` defines the messages for syncing and for awareness, which carries cursors and presence without storing them in the document.
- Updates are binary and can be merged without loading the document, so the server can store and relay them without looking inside.

We wrote the WebSocket provider ourselves instead of using `y-websocket`, because ours has to refresh the session, react to the close codes of the contract, keep to the message limit and know which edits have not reached the server.

A CRDT guarantees that everyone sees the **same** result, not that it is the one people wanted. These are our rules for the cases where it matters:

- **The same property changed by two people:** one of the values wins, for everyone. This includes the text of a note, which is one property and not a shared text.
- **A change during my drag:** my drag wins over the properties it changes, and the others keep the new value.
- **A deletion wins** over a drag or typing in progress. The gesture ends, and what was being typed is lost. Undo does not bring back what someone else deleted.
- **Undo** skips the properties that someone else changed afterwards.

## Consequences

- Edits made while disconnected need no special code: on reconnecting, both sides exchange what the other is missing. Saving them on disk is milestone 5.
- The server cannot reject an invalid element, because it does not read updates. Every client validates what arrives and ignores what does not match `elementSchema`.
- The protocol does not confirm updates. After sending edits, the client sends another sync step 1. Messages stay in order, so the answer means the server has received them. This costs one more round trip after an edit, and the answer includes the document's list of deletions.
- Documents grow with their history and not only with their content. We have not measured by how much. The server's snapshots are the place to look if it becomes a problem.
- Two people typing in the same note at once do not see their texts merged. If that is needed, the text can become a `Y.Text`.
- We have not benchmarked Yjs against OT or against other CRDT libraries. The choice is about the design and the work involved.
