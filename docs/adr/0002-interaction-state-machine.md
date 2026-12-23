# 0002. Model interactions as a state machine

- **Status:** Accepted
- **Date:** 2026-12-23

## Context

The same pointer events mean different things: pressing on an element can become a click, a drag, a shift-click or half of a double-click, and the active tool changes all of it. With flags such as `isDragging` and `isResizing`, nothing prevents two from being true at once, and every new tool adds combinations to check. The spec asks for a finite state machine, with XState or a typed reducer.

## Decision

Use a typed reducer (`machine.ts`): a pure function from a state and an event to the next state and a list of commands.

- States are a discriminated union (`idle`, `pressing`, `panning`, `editing` and one per gesture), and each holds only the data that makes sense in it.
- The machine knows positions and ids, and nothing about elements, the canvas or the document. The engine runs its commands.
- While a gesture is in progress, the engine shows a **preview**: it recomputes the elements from how they were at the start. The document changes once, when the gesture finishes.

We did not choose XState. Our machine has no nested or parallel states, timers or async work, which is where it helps most, and the reducer needs no dependency.

## Consequences

- Click, drag and cancel rules are tested as plain data, without a browser.
- Cancelling is dropping the preview, and one gesture is exactly one undo step.
- Rounding errors do not build up during a drag, because each frame starts over from the original elements.
- In milestone 3, other people will only see a drag when it ends, unless the preview is also sent to them. Yjs awareness, already planned for the cursors, is the natural place.
- If interactions ever need parallel states, we should look at XState again.
