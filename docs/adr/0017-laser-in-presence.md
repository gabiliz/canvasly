# 0017. Send the laser pointer as presence

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

The laser pointer draws a trail that everyone sees for about a second. Nothing about it may be saved, undone or counted as an unsent change, and it has to go away for everyone, also when the connection of the person who points is lost.

## Decision

- **The trail is a field of the presence**, next to the cursor. Presence already reaches everyone on every server, is never stored, and is limited to 20 messages per second.
- **Every message has the whole trail**, with up to 32 points. Presence replaces what was there, so a message that is lost or joined with the next one does no harm.
- **Only the person who points has a clock.** They take the old points out, and the others draw what is left. The clocks of two computers are never compared.
- **32 points are enough because they are chosen.** The ones that the shape misses the least go first, and a smooth curve goes through the rest. Two fast circles of 500 px in one second stay within 5 px of the real movement.
- **Whoever receives a trail hides it when it does not change for two seconds.** While someone points it always changes sooner. Without this, the trail of a lost connection could stay for about 30 seconds, until the presence of that person ends.

What we did not choose:

- **A message type of its own**, with only the new points. It would send less, but the server would need to know it, and a lost message would leave a hole.
- **An element that is deleted after a second.** It would be saved, and stay in the history of the document.

## Consequences

- Pointing fast sends about 20 messages and 17 kB per second to each person on the board. We measured it in Chromium, with the circles of `laser.spec.ts`.
- A server from before this drops the field, so the others see the cursor without the trail.
- Pressing again starts a new trail and ends the one before, because there is only one list of points.
