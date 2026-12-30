# 0012. An arrow passes through points

- **Status:** Accepted
- **Date:** 2026-12-29

## Context

An arrow stored one number, `bend`: how far its middle is from the straight line between its ends. So the middle could not follow the pointer to the sides, and an arrow could not go around something. People expect what Excalidraw does: dragging the middle makes a point, and the curve passes through it.

## Decision

- **An arrow has an optional list of points**, and the curve passes through all of them: a Catmull-Rom spline, the same kind of curve as in Excalidraw.
- **`bend` stays.** Arrows that have it look the same as before, and the panel still offers the simple curves. When an arrow gets a point, its `bend` no longer counts. Choosing a simple curve removes the points.
- **Points are positions on the board**, and not relative to the ends. They stay where someone put them when one attached element moves, as in Excalidraw. When both attached elements move, turn or grow together, the points go along, and that is part of the same step.
- **The whole list is one value** in the document.

## Consequences

- The points of an attached arrow have to be written when both of its elements move. Other arrows still need no change when an element moves.
- When two people change the points of the same arrow at the same time, one of the changes wins.
- A tab from before this version draws these arrows without their points. It does not delete them, but if it moves the arrow, the points stay behind.
- The keyboard can choose the simple curves, and cannot make or move points.
