# 0013. A see-through element blends as a whole

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

Any element can have an opacity. Most elements are painted in several calls: a fill, then a line, then text. With `globalAlpha` on each call, the fill would show through the line, and the parts would look darker where they overlap. People expect the whole element to fade, as in other drawing apps, and as an SVG group does. The canvas has no groups.

Copying each element from another canvas solves it, but switching between the two canvases for every element is slow: a prototype drew 5,000 see-through elements at 4 FPS.

## Decision

- **An element that one call paints gets the opacity directly**, for example a stroke of the pen or a shape without a fill. No pixel is painted twice.
- **The others are first painted opaque on a sheet**, an extra canvas of 2048 × 2048 pixels. Then each is copied once to the board with its opacity.
- **The sheet holds as many elements as fit.** The next see-through elements are painted on it together, side by side, and each is copied when its turn in the paint order comes.
- **An element larger than the sheet is copied in pieces** that meet and do not overlap.
- **An exported SVG uses `<g opacity>`**, and an exported PNG goes through the same code as the board.
- **Opaque elements never touch the sheet**, and it does not exist until the board has an element that needs it.

## Consequences

- The sheet takes 16 MB for each board that needs it.
- See-through elements cost more to draw. In a scratch test, 5,000 at 50% took 7.7 ms of JavaScript per frame instead of 2.5 ms, and reached 93 FPS (2026-12-30, headless Chrome without a limit on the FPS, 2560 × 1440, Apple M2 Pro). `pnpm bench` does not measure them.
- Text in a see-through note changes color slightly while it is edited, because a text field and not the canvas shows it then.
- Opacity is optional in the document. A tab that was open since before this version draws these elements opaque until it is loaded again.
