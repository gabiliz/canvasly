# 0020. Each element says which frame it is in

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

A frame is a box with a name. It takes what is inside along when it moves, and can be exported alone. Two people can move the frame and its content at the same time, also offline, and deleting a frame must never lose what is in it.

## Decision

- **An element has the id of its frame**, in the optional field `frameId`. The frame has no list of its content, for the same reason as groups (ADR 0014).
- **The id only counts while the frame exists and the element touches it.** So a deleted frame, or an element that ended up far away, needs no cleaning up. Undoing the deletion gives the frame its content back.
- **The middle decides who goes in and out**, when someone draws, moves, pastes or resizes. The frame on top wins, and something that covers the whole frame, such as a background, stays out. Only the person who acts writes this, in the same step to undo.
- **A frame that moves takes nothing in on its way.**
- **A group goes in and out as one, and moves with the frame as one**, also a part that does not touch the frame.
- **An attached arrow is where its elements are.** It is in a frame when everything that it is attached to is, and its own `frameId` does not count. Arrows do not attach to frames, which would catch every arrow that is drawn in them.
- **Two people at the same time:** whoever moves a frame adds the distance to the newest place of each element, and does not put back what someone else just moved. Whoever holds an element keeps it under the pointer.
- **Locks work as before** (ADR 0014): a locked element stays where it is when its frame moves, and does not go in or out.
- **Cutting a frame takes its content, and deleting it does not.** What is cut is in the clipboard, and leaving it would give two of everything.

What we did not choose:

- **Working out the content only from the place.** A frame would pick up everything that it passes over.
- **Places relative to the frame.** Moving a frame would be one write, but a tab from before this would show all of the content in the wrong place, and deleting the frame would have to move everything.
- **Cutting off what passes the border.** Something could be there without anyone seeing it.

## Consequences

- Frames have one level, as groups do. One that is drawn inside another does not move with it.
- Moving a frame writes to all of its content, as moving the same elements selected does. With 1,000 elements in it, both stay at 119 to 120 FPS, in Chrome with a window on an Apple silicon Mac.
- When two people change the same things offline, the CRDT picks one of the two places. An element can end up out of its frame, or over it without being in it until someone moves it. A group that one person makes meanwhile can come apart. Nothing is lost.
- Whoever holds an element now wins on both axes. Before, a move by someone else on the other axis was kept.
- A tab from before this does not show frames, and does not delete them. It leaves them out of a file that it opens, and says so. It cannot paste a copied frame, nor what was copied with it.
