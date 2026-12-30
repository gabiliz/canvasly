# 0015. A look changes only the colors that nobody chose

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

A board can have one of six looks, which set the lines, the corners, the font, the paper and the grid together. A look also has colors for shapes, lines and notes. Changing it has to recolor what is already on the board, or a dark blueprint would keep the pastel shapes of before. But a color that someone chose means something, for example red for what is late, and has to stay. Boards from before the looks do not say which colors were chosen.

## Decision

- **Each element keeps the color that the look gave it**, in the optional fields `lookFill` and `lookStroke`. A color is the default while it is the same as that one, and then the next look changes both. When someone chooses a color, the field becomes `null`, even if it is the same color.
- **The field has a color, and not a yes or no.** A tab from before the looks changes `fill` and knows nothing about the field. With colors, the two are then different and the choice stays.
- **An element without the field has a default color only if it is exactly the old default** of its kind. It gets the field when someone chooses a look. That old color is also a default next to the mark of a look, because undoing the first look of a board while someone else chooses another can leave the two together.
- **Whoever chooses the look changes the elements**, in the same transaction as the settings, so all of it is one step to undo. Nobody writes anything when a board opens or a change arrives, because then several people would write the same thing.
- **Choosing a look writes everything that it decides**, also what stays the same: the default colors, and the size of texts and notes when it sets the font. Otherwise some of it would still belong to the look before, and go away when someone undoes that one. A color and its field are always written together, for the same reason.
- **The look is saved by name, next to the settings that it sets.** Each setting can still be changed on its own. The name says which colors new elements get.
- **Automatic text is not recolored.** It has the ink of the look, or the color that can be read when someone chose another paper.
- **New boards start in Studio.** The browser that created the board writes it, once the server says that the board is empty. It is not a step to undo. Boards that already exist do not change.

## Consequences

- Changing the look writes to every element in default colors. With 20,000 rectangles or notes that is one update of up to 2.0 MB, below the limit of 5 MB per message. The first look of a board is the biggest, because it creates the fields.
- What someone draws while another person changes the look can arrive in the colors of before. The next look changes it, and so does choosing the same one again.
- A note or a text that someone resizes at the same moment as another person chooses a look can go back to the size from before. One of the two changes counts.
- A copy made by a tab from before this version has no fields, so its colors count as chosen, unless they are the old defaults.
- A look does not change how thick existing lines are. Its thickness is only for new ones.
- If the page closes before a new board has loaded for the first time, the board stays without a look.
