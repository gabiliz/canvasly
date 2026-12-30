# 0008. Keep offline edits on disk

- **Status:** Accepted
- **Date:** 2026-12-23

## Context

Edits made without a connection lived only in the tab, so closing it lost them. Yjs merges them whenever they arrive ([ADR 0006](0006-crdt-with-yjs.md)), so it is enough to keep the document somewhere. `y-indexeddb` stores each update of a document in IndexedDB, and loads them again. But it does not answer some of our questions:

- **Is an edit on disk already?** It ignores failed writes, and does not say when one finishes.
- **Which edits did the server not confirm?** It stores the document, which is the same with or without them.
- **Whose edits are they?** Several people can use one browser.

## Decision

Use `y-indexeddb` for the document, with one database per user and board, and add what is missing in the store that it leaves to applications.

- **Saved means that the transaction finished.** After each edit we write a mark, in a transaction that also covers the store of the updates. Transactions that share a store run in order, so when ours finishes, the write of the edit is over. If that one failed, the database gets its `abort` event before, and we stop using the copy. The transaction asks for `strict` durability, because the default can finish before the system has written the data.
- **The marks say what is unsent.** Each tab has its own, with a number that grows with each edit. When the server confirms, a tab removes its mark and those it found on opening, but not one that has grown since: another tab has newer edits. A copy with a mark opens as unsaved.
- **Check who is signed in first.** The page checks the session and the access before every connection, also the first. Otherwise edits could go out with the cookies of another account. It costs one more round trip when a board opens.
- **Leaving asks only when something would be lost.** With a connection, leaving still waits up to a second for the last edits, so that others get them now and not the next time.
- **A copy that cannot be sent is shown, not hidden.** If the user lost access and there are marks, the board opens from the disk and says why, with a button to discard. Without marks the copy is deleted. A former editor's copy never becomes a viewer's, because the server may have refused its last edits without saying so.
- **Signing out deletes the copies of that user**, and asks first if there are marks. A session that ends by itself keeps them.
- **Without a disk, everything works as before**, with the warnings. That is also what happens when it is full, when another tab deletes the copy, or when it does not answer in 3 seconds.

We did not write our own storage, because loading and compacting updates is what `y-indexeddb` does well. We also did not store the unsent edits apart: every edit would be written twice, and the two could disagree.

## Consequences

- **The app itself still needs a connection to open.** That needs a service worker, which this does not have. Offline, a board that is open keeps working. One that was closed opens again only when the server can be reached.
- **The copies do not grow for ever.** From 500 stored updates, `y-indexeddb` replaces them with a single one after a second without changes. In a test, 662 updates became one. While changes never stop for a second they pile up, until the first pause or, if the tab closes before, the first pause of the next time.
- **Storing is cheap.** We measured it with 5,000 elements on an Apple M2 Pro, in headless Chromium with a profile on disk:

  | Median (worst)                         | One new element | Duplicate and undo all 5,000 |
  | -------------------------------------- | --------------: | ---------------------------: |
  | Main thread, whole gesture             |  1.6 ms (12 ms) |                56 ms (93 ms) |
  | Main thread, calls that start to store | 0.2 ms (0.4 ms) |              1.6 ms (1.8 ms) |
  | From the gesture until it is on disk   |  5.8 ms (12 ms) |              4.7 ms (5.3 ms) |

- We depend on `y-indexeddb` writing an edit before we write its mark, which is why its listener has to be the first on the document. If the browser dies between the two, the edit is on disk without a mark. It is still sent the next time, but does not count as unsaved.
- `y-indexeddb` has a defect that we work around. If a board closes while it is replacing its updates with a single one, it deletes those of other tabs without having read them. We stop the replacement by setting a private field, so check `attached-copy.ts` when updating it.
- Signing out can warn about edits that did arrive, when the tab closed before the server confirmed them. The texts say "may".
- The copy of a board that someone else deleted stays until its address is opened again or the user signs out.
- The copies are not encrypted. Someone with access to the browser profile can read them, as with anything else that a site stores.
- The browser can delete them when it runs out of space, and Safari does after a week without visiting the site. We do not ask for persistent storage, because some browsers show a question that is hard to understand.
- After a long time offline, the edits can be larger than the server takes in one message. They are sent in parts of 1 MB, about 20 per second at most, and after a lost connection only what is missing is sent again. Meanwhile, others can see a part of them. Only a single property over the limit of 5 MB cannot be sent. It stays on disk, so the board would fail in the same way each time, and the message about it has a button to discard the edits.
