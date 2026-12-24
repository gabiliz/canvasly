# 0005. Share boards between instances with Redis pub/sub

- **Status:** Accepted
- **Date:** 2026-12-23

## Context

Two people on the same board can be connected to different API instances, so a change that reaches one instance must reach the others. The options were:

- **Sticky rooms:** the load balancer sends everyone on a board to the same instance. No messages between instances, but the balancer must route by board, one busy board cannot be spread, and when an instance dies or a deploy moves the boards, two instances can still have the same one open for a while.
- **Redis Streams:** Redis keeps the messages, so an instance that was away reads what it missed. But something has to trim the streams, and an instance that was away for longer than that needs another way to catch up anyway.
- **Redis pub/sub:** the simplest and with the least delay, but a message is delivered at most once. Whoever is not subscribed at that moment never gets it.

Yjs changes what a lost message costs. Updates can be applied twice and in any order, and two documents can compare state vectors and exchange exactly what is missing.

## Decision

Use pub/sub, with one channel per board, and let Yjs repair what it loses.

- Each instance keeps one `Y.Doc` per open board. It subscribes on a dedicated connection while the board is open, and ignores its own messages.
- **It subscribes before it loads** the board from Postgres, so nothing falls between the two.
- **After loading, and after either Redis connection comes back, it says hello** with its state vector. The other instances answer with what it is missing and with their own state vector, and it answers those. This covers updates that were published but not stored yet, and lost messages in both directions. Deletions are not in a state vector, but Yjs sends all of them in every answer.
- **Postgres does not depend on Redis.** The instance that got an update from a client stores it, in batches of 200 ms. Compaction into the snapshot takes a Postgres advisory lock per board, and deletes only the rows it read.
- Presence uses the same channel. A lost message is fixed by the next one, since clients renew their state every 15 seconds. States that nobody renews time out after 30 seconds, on each instance by itself, so an instance that dies leaves no ghost cursors.

Access changes use a channel of their own. The instance that makes the change checks its own connections at once and answers the request without waiting for Redis. Losing a message would leave a door open on the others, so every connection is also checked again every 60 seconds.

## Consequences

- Any instance can serve any board, and the load balancer needs no special rules.
- While Redis is down, people on the same instance keep working together and everything is stored. People on different instances stop seeing each other's changes until it is back. A board that is not open yet on an instance cannot be opened there, because it could not subscribe, and new instances do not start.
- When an instance dies, it loses at most the updates it had not stored: about 200 ms of them, or more if Postgres was failing. The clients still have them and send them when they reconnect. If another instance had the board open, its next snapshot has them too.
- Every instance with a board open gets all of its traffic and keeps the whole document in memory. That is fine for boards with tens of people. For much bigger ones, sticky rooms would save that work, and could be added on top as an optimization.
- Hellos are answered by every other instance, so after a Redis restart the messages grow with the square of the instances that have the same board open.
