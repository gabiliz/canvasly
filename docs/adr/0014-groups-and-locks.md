# 0014. Groups and locks are fields of each element

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

People want to move several elements as one, and to keep a background or a title from moving by accident. Two people can group, lock and edit the same elements at the same time, also offline. The server only relays changes, so it cannot decide who wins.

## Decision

- **A group is an id that its elements share**, in the optional field `groupId`. There is no list of members to keep in step with the elements, so a deletion needs no cleaning up. An element that is left alone with an id counts as not grouped.
- **Groups have one level.** Grouping two groups makes one group of all their elements.
- **A lock protects against accidents. It is not a permission.** Any editor can unlock. The interface does not move, restyle, reorder or delete a locked element, and the server does not check it.
- **When someone locks an element that another person is changing, the lock wins** and the gesture ends, as with a deletion. Text is the exception: what was typed before the lock arrived is saved, on top of the newest version, and then the editor closes. The lock stays.
- **Aligning and spacing move a group as one.** One locked member holds all of it, because moving only the others would break it up.
- **Attached arrows do not count for alignment**, because their ends follow what they are attached to. One with a loose end moves with its group.
- **An arrow that comes along with its group stays attached**, also to a locked member and to something outside of the group. An arrow that someone moves without another element of its group lets go of what does not move with it, as before.

## Consequences

- Two people who group different elements at the same time both get their group. When the same element is in both, one of the two ids wins for it.
- A drag of a mixed selection moves only what is not locked.
- Someone with a modified client can still change a locked element. Only the viewer role prevents changes.
- A text or code block that someone emptied keeps its old text when it gets locked, because saving it empty would delete it.
- A tab that was open since before this version ignores groups and locks until it is loaded again. An element that it changes and then duplicates gives a copy in the same group, and locked if the original is.
