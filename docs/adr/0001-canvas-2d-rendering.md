# 0001. Render the board with Canvas 2D

- **Status:** Accepted
- **Date:** 2026-12-23

## Context

The board has to pan and zoom at 60 FPS with 5,000 elements, which means redrawing the whole view on every frame. It will also need freehand strokes, text, hit-testing, PNG and SVG export, and an accessible alternative. The options were SVG, Canvas 2D and WebGL.

- **SVG** gives hit-testing, CSS and DOM events for free. But each shape is at least one DOM node, so the browser keeps style, layout and paint data for thousands of nodes, and we cannot control what a frame costs.
- **WebGL** has the highest ceiling. But it only draws triangles: anti-aliased strokes, curves, arrowheads and especially text would each need their own solution (tessellation, glyph atlases) or a large library.
- **Canvas 2D** draws paths, strokes and text natively, and costs one DOM node for any number of shapes. It remembers nothing about what it drew, so culling, hit-testing and accessibility are up to us.

## Decision

Use Canvas 2D, with:

- An **R-tree** (`rbush`) over the elements' bounds. It answers both "what is in view" and "what may be under the cursor". An exact test per shape then decides the hit.
- **Two stacked canvases**: one for the elements and one for interaction feedback, so hovering never redraws the scene. We chose this over dirty rectangles because panning and zooming, the most expensive case, change every pixel anyway.
- **Drawing on demand**: at most one draw per animation frame, and none while nothing changes.

The renderer only needs a 2D context, a scene and a camera. It does not touch the DOM, so it can also run in a worker with `OffscreenCanvas` ([ADR 0007](0007-draw-in-a-worker.md)).

## Consequences

- The target is met on the main thread, even with every element in view. See [benchmarks.md](../benchmarks.md). We only measured Canvas 2D: the case against SVG and WebGL is about their design and the work involved, not about a benchmark of ours.
- Drawing time grows with the number of elements **in view**, because each one is its own path, fill and stroke. Culling does not help when zoomed out to see everything. If that becomes a problem, the next steps are simpler drawing for tiny elements, and only then WebGL. The worker of ADR 0007 frees the main thread, but does not draw faster.
- Screen readers see a single image. Milestone 5 adds the parallel DOM list of elements that the spec asks for.
- SVG export needs its own code path.
