# 0016. Undo fills in what Yjs would leave missing

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

`Y.UndoManager` undoes a change to a property in two parts: it deletes the value that this user wrote, and puts the one from before back. When someone else wrote the same property at the same time, it does not do the second part, so as not to overwrite them. But it still does the first. When the value of this user was the one that counted, the property is then gone for everyone.

An element without a required property is not valid, so it disappears (ADR 0006). There are two ways to get there, and both need only two changes that cross on the way:

- Two people move the same element, and the one whose move counted undoes it.
- One person deletes an element while another moves it, and then undoes the deletion. The element comes back without its position. This needs the move to reach the server before the deletion.

Reloading does not help. The element stays in the document, incomplete.

## Decision

- **After undoing or redoing, the board looks at what the step had overwritten or deleted.** A property that has no value now gets the one from before the step. It is the same transaction, so it is one message and one step.
- **Nothing that has a value is touched.** What someone else changed after seeing the step is still there, so it stays, as in ADR 0006.
- **The settings of the board work the same way.**

What we did not choose:

- **`ignoreRemoteMapChanges`**, an option of the `UndoManager`. Nothing disappears with it, but undoing also takes back what others changed later.
- **Defaults for missing properties when reading.** There is no default for a position, and each client would show something that is not in the document.
- **A second change after the undo.** Others would see the element disappear for a moment, and redo would not work across it.

## What it needs from Yjs

This was written for **Yjs 13.6.33**. These parts are exported or public, but its documentation does not promise them:

- `StackItem.insertions` and `deletions`, with `iterateDeletedStructs` and `isDeleted` to read them, and the content of the items, which the `UndoManager` keeps from being collected.
- `undoing` and `redoing` of the `UndoManager`, which it reads when the transaction ends.

The last tests in `undo-together.test.ts` check them one by one, also that Yjs still has this behavior. If those fail after an update, read this first. If only the last one fails, Yjs may have fixed it, and this code can go.

## Consequences

- The change of the other person that did not count at first does not come back. Yjs has already dropped its content, so the element goes to how it was before the step.
- A step that no longer changes anything is still skipped, and the one before it is undone. So someone who drew an element and moved it can remove it with one undo, when the move of someone else counted.
- Elements that lost a property before this version stay as they are. The server drops old values when it compacts a board, so opening them again would mean making values up. While the tab where someone undid is still open, redo brings them back.
- A tab from before this version can still cause it, until it is loaded again.
- Undoing a change to the colors of 5,000 elements takes 23 ms, and took 21 ms before (median of 9, in Node 24 on an Apple silicon Mac, without drawing).
- Yjs 13.6.33 can also fail to apply an update after several people delete, undo and redo the same element without seeing each other's changes. It happens without our code, in about 1 of 3,000 rounds of the random test. This does not change it.
