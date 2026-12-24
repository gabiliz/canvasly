# 0007. Draw the board in a worker

- **Status:** Accepted
- **Date:** 2026-12-24

## Context

The main thread already drew 5,000 elements at the refresh rate of the display ([ADR 0001](0001-canvas-2d-rendering.md)). But drawing shares that thread with input, React and merging other people's edits, and it grows with what is in view. `OffscreenCanvas` lets a worker draw instead. We built both and [measured them](../benchmarks.md):

| 5,000 elements in view            | Main thread |   Worker |
| --------------------------------- | ----------: | -------: |
| FPS while panning (120 Hz)        |         119 |      120 |
| Main thread busy, each frame      |      2.4 ms | < 0.1 ms |
| Frame requested until it is drawn |      2.4 ms |   3.5 ms |

The worker is not faster. It costs about a millisecond more per frame, plus copying whatever changed, and with 20,000 elements in view it draws fewer frames than the main thread. What it buys is a main thread that is almost free, whatever is in view.

## Decision

Draw in a worker when the browser can, and on the main thread otherwise.

- **Only drawing moves.** Input, the state machine, hit-testing and the document stay on the main thread. The worker keeps its own copy of the scene and gets what changed, so panning sends no elements at all.
- **Both canvases go to the same worker.** With the overlay on the main thread, the selection would run ahead of the element it surrounds.
- **One frame at a time.** While the worker draws, newer frames replace each other and their changes are merged. A slow worker skips frames, and never falls further behind the pointer.
- **The worker draws as soon as the message arrives**, and does not wait for its own animation frame. That wait cost about one frame of delay.
- **One `paint` function for both.** The two painters only differ in how a frame gets to it. If the worker does not load or fails, the board starts again on the main thread.

## Consequences

- The scene exists twice in memory, with its index.
- Gestures that change thousands of elements copy them on every frame. Moving 5,000 at once still runs at 117 FPS. If that matters one day, the worker could get only the distance.
- What the DOM draws on top, such as the text editor and other people's cursors, can be a frame ahead of the canvas while panning. We have not measured this.
- Text on the canvas looks slightly heavier in Chrome on macOS, because a worker does not see the page's `font-smoothing`. The layout is the same.
- A canvas can go to a worker only once, so every engine gets new ones. That is why `CanvasView` creates them outside of React.
- A web font has to be loaded in the worker too. The board has had some since [ADR 0011](0011-board-look.md).
- We only measured on one fast computer. We expect the free main thread to matter more on slower ones, but have no number for it.
