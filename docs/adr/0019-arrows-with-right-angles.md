# 0019. Work out the path of an arrow with right angles

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

In a flow chart, arrows go from box to box with right angles. The path has to follow the elements while anyone moves them, and everyone has to see the same one, on the board and in a file.

## Decision

- **Only `route: 'elbow'` is saved.** The path is worked out from the two ends and the elements that they are attached to, and from nothing else. So each screen, the worker that draws, the PNG and the SVG get the same one, and moving an element still writes nothing to its arrows (ADR 0012).
- **It goes around the two elements that it connects, and not around others.** It can cross another shape, and its text can be over the text of that shape. The usual case is an arrow that goes back to an earlier step, such as "try again".
- **It tries a few simple paths**, with up to three corners, that turn halfway between the elements or at a margin around each. The one with the fewest corners wins, then the shortest, and then a fixed order of the sides. Changing the start with the end gives the same path.
- **The path is kept next to the arrow in memory**, in a `WeakMap`, and not in a property. A property would reach the document, the clipboard or a file sooner or later.

What we did not choose:

- **Saving the corners.** Moving a shape would write to all of its arrows, two people moving the two shapes would write different corners, and undo would bring old ones back.
- **A search on a grid around every element**, as in Excalidraw. It is what going around other elements needs, it costs more, and moving any element could change any arrow.

## Consequences

- Nobody can move a piece of the path by hand. `bend` and `points` stay in the document and do not count.
- Deleting one of the elements, or copying only the arrow, can change the path, because there is one less thing to go around.
- New rules for the path would change how boards that exist look, and two versions of the app can show different paths until everyone reloads.
- A tab from before this shows a straight or curved arrow in the same place.
- Moving a shape with 500 attached arrows stays at 118 to 120 FPS, also drawn by hand and with text, in Chrome with a window on an Apple silicon Mac. The main thread takes 2.8 ms for each frame when it also draws, and 1.8 ms when a worker does.
