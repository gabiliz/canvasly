# 0011. The look of a board is part of the board

- **Status:** Accepted
- **Date:** 2026-12-24

## Context

People want to choose how a board looks: colors, hand-drawn or clean lines, round or square corners, a font, and a background such as a cutting mat. Everyone on a board has to see the same thing, also offline, and boards made before this have none of these values. The drawing happens in a worker, which loads its own fonts and does not see the styles of the page.

## Decision

- **The look is stored in the document**, in a second Yjs map called `settings`. It is shared, saved, undone and merged like the elements, and the server did not change. Only the choice to hide the grid is personal.
- **Every new value is optional.** A missing or invalid setting counts as the look that boards had before, so old boards need no migration.
- **`auto` is a color.** It follows the light or dark theme of each person. On a background that someone chose, the text and the grid get a color that can be read on it.
- **Hand-drawn lines are computed, not stored.** The wobble is random, but it starts from the id of the element, so everyone sees the same line and it does not shake while something moves.
- **An arrow stores how much it bends as a share of its length.** The curve keeps its shape when a connected element moves.
- **Fonts come with the app**, so no other server learns who opens a board. Each thread loads the ones that it uses, and a font is only named after it has loaded. Chrome remembers what a name meant on a canvas, so naming it earlier would keep the fallback.
- **Syntax colors are computed in each browser** by `highlight.js`, through `lowlight`. Only the text, the language and the name of the theme are shared. The code for it loads the first time a board has a code block.
- **The interface follows the font and the corners of the board** by setting CSS variables of Forge UI. Its components did not change. Until someone chooses corners, the interface keeps the ones of the theme, and the menu marks none of the choices.

## Consequences

- A text has a different size in each font, so changing the font of the board changes every text and note, in one undo step.
- A tab that was open since before this version ignores the elements that it does not know, such as code, until it is loaded again.
- Hand-drawn lines cost more. With 5,000 elements in view the board still draws at 119 FPS, and with 10,000 at 94 instead of 120 ([benchmarks](../benchmarks.md)).
- An exported SVG carries the fonts that it uses, which makes it bigger. The grid is not exported.
- Someone can choose colors that are hard to read, for example a yellow line on white. We only choose the colors that are `auto`.
- There are no images. They would need file storage, limits and checks on what people upload.
