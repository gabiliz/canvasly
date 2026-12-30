# 0018. Text belongs to its shape or arrow

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

People write inside shapes and on arrows, and expect the text to go with them. The ends of an attached arrow come from its shapes and are not saved (ADR 0012), so nothing about its text may need a write when a shape moves. The room that a text needs depends on its size and on the size of its shape, which two people can change at the same time.

## Decision

- **The text is three optional properties of the element**: `text`, `color` and `fontSize`. It is not an element of its own, so there is nothing to keep together when someone copies, groups, deletes or undoes.
- **The place of the text on an arrow is worked out and not saved.** It is the middle of the path by its length, and only uses the points of the path. It breaks at a fixed width, so that moving a shape does not change its lines.
- **The line of an arrow is clipped around the text.** Nothing is painted behind the letters, so the grid and other elements still show there. The canvas and the SVG clip with the same box.
- **A shape grows when its text does not fit, and never shrinks by itself.** It gets wide enough for its longest word, up to 12 times the size of the text, and then tall enough for its lines. A longer word, such as an address, breaks.
- **Width, height and size of the text are written together** for a shape with text, as for a note. Otherwise undo could leave the size from one person with the letters of another (ADR 0016).

What we did not choose:

- **A text element attached to the shape**, as in Excalidraw. Every operation on one would have to remember the other, and two people could separate them.
- **Making the letters smaller to fit.** Shapes next to each other would have different sizes of text.
- **A rectangle in the color of the board behind the text of an arrow.** It would hide the grid and what is under it.

## Consequences

- Everyone measures with their own font, so lines can break in slightly different places on two computers. A word that is a little wider uses the padding before it breaks.
- The index of the scene has to know the font, because the text of an arrow can be wider than the arrow. It is updated when the font changes or finishes loading.
- Clearing the text does not give the shape its old size back. Undo does.
- Someone who makes a shape smaller can cut its text, as in a note.
- The line is cut wherever it passes behind the text. A tight curve can lose more than its middle, and a small piece of it can be left alone. Cutting only the middle would draw the rest over the letters.
- Automatic text on an arrow has the color for the board, also when the arrow passes over a dark shape.
- A tab from before this shows no text, and does not delete it. A copy or a file made there does not have it.
- Moving a shape with 500 attached arrows stays at 120 FPS with and without text, also with lines drawn by hand, in Chrome with a window on an Apple silicon Mac. The commands to draw a frame take 1.7 ms instead of 0.7 ms.
