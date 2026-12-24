# Architecture

Canvasly has a web app, an API that can run as several instances, Redis between the instances and Postgres for storage. The code that both sides share, such as schemas and constants, is in `packages/shared`.

```mermaid
flowchart LR
  A[Ana's browser] -- WebSocket --> P1[Web server 1]
  B[Bruno's browser] -- WebSocket --> P2[Web server 2]
  P1 --> I1[API instance 1]
  P2 --> I2[API instance 2]
  I1 <-- pub/sub --> R[(Redis)]
  I2 <-- pub/sub --> R
  I1 -- updates and snapshots --> D[(Postgres)]
  I2 -- updates and snapshots --> D
```

- **The browser sees one origin.** A web server serves the app and passes `/api` and `/ws` on to the API, so the cookies need no exceptions. Any instance can serve any board. The two web servers here only exist to choose an instance for each person.
- **The document is a CRDT** (Yjs). Each browser and each instance with the board open has a full copy. Every copy that has the same changes is the same, whatever the order they arrived in.
- **The API relays and stores changes.** It checks who may send them, but it does not read or merge elements itself.

## The path of an edit

```mermaid
sequenceDiagram
  participant A as Ana's browser
  participant I1 as Instance 1
  participant R as Redis
  participant I2 as Instance 2
  participant B as Bruno's browser
  participant D as Postgres
  A->>A: Change the local document and draw it
  A->>I1: Update (at most every 50 ms)
  I1->>I1: Check the role
  I1->>R: Publish on the board's channel
  R->>I2: Update
  I2->>B: Update
  B->>B: Merge it and draw it
  I1->>D: Store the updates of the last 200 ms as one row
  A->>I1: "What am I missing?" (sync step 1)
  I1->>A: Answer, so everything before it has arrived
```

1. The edit goes into Ana's own document first. She never waits for the network to see it.
2. The provider (`apps/web/src/collab/provider.ts`) sends the update. Edits made within 50 ms of the last message go together in the next one.
3. Instance 1 drops the update if Ana is a viewer. Otherwise it applies it to its own copy, sends it to the other people it has on this board and publishes it in Redis.
4. Instance 2 gets it from Redis and sends it to Bruno.
5. Only instance 1 stores it, because the edit came from one of its clients. After 200 rows, and when the last person leaves, it folds the rows into one snapshot.
6. Yjs has no confirmation for updates. The provider asks for a sync step after its edits, and the answer means that the server has received them. Until then the edits count as unsent.
7. Meanwhile, Ana's browser also stores the edit on disk. Leaving the board asks first only if that has not finished or is not possible.

The next time Ana opens the board on this device, it appears from the disk, and unsent edits are still unsent. The provider checks that she is signed in and can edit, connects, and both sides exchange what the other is missing. There is one copy per user and board, and signing out deletes those of that user. See [ADR 0008](adr/0008-offline-edits-on-disk.md).

The app itself needs a connection to open, because there is no service worker.

Cursors, names and views take the same path as awareness messages, and are never stored. The delay between two people on two instances is measured in [benchmarks.md](benchmarks.md#sync-latency-between-two-people).

## When something fails

| What fails                       | What people notice                                                                                                                                                                                        | What brings it back                                                                |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Someone's network                | They keep editing, and see that the changes are saved on this device and will be sent                                                                                                                     | On reconnecting, both sides exchange what the other is missing                     |
| An instance stops (SIGTERM)      | "Reconnecting…" for a moment                                                                                                                                                                              | It stores what is pending before it ends. The browsers connect again by themselves |
| An instance is killed or crashes | The same                                                                                                                                                                                                  | The browsers send again what the server is missing                                 |
| Redis                            | People on different instances stop seeing each other. Boards that are not open may not load. Removing someone or signing out works at once on the instance that did it, and within a minute on the others | The instances compare their copies when it is back                                 |
| Postgres                         | Nothing on an open board. Everything else fails                                                                                                                                                           | The instances keep the changes in memory, and try again until they are stored      |
| The disk of this device          | They keep editing. Leaving with edits that were not sent asks first                                                                                                                                       | Opening the board again, when the disk works                                       |
| Edits over 5 MB in one message   | A message says that they were not sent                                                                                                                                                                    | Nothing. They stay on this device until the person discards them                   |

**What a kill can lose.** Changes that an instance has received but not stored exist only in its memory, in the browsers that have the board open, and in the other instances that do. Normally these are the last 200 ms. While Postgres is down, they are everything since it stopped. Any browser or instance that still has them gives them back, and so does the copy on disk of anyone who opens the board again on the same device. They are lost only when none of these exists: for example, when the only person on the board signs out, or uses a browser that cannot store it, before connecting again. That person gets no warning in this case, because the server had already confirmed that it received the changes.

**When the session ends or access is removed** while there are unsent edits, the board stays open and says why they were not sent. If that happened while the board was closed, it opens from the disk and says the same. Before connecting again, the page checks that the same person is signed in, so edits never go out in someone else's name.

A normal stop waits up to 8 seconds for Postgres. After that, what is not stored has the same risk as in a kill.

The end-to-end tests in `apps/e2e` cause each failure in this table and check what happens to the edits. They do not check that a board may not open without Redis, that everything else fails without Postgres, or a disk that is really full, only one that is blocked and one where a write fails. How access changes work without Redis is checked by the API tests.

## Access

- Signing in gives the browser two cookies: an access token for 15 minutes and a refresh token for 30 days. See [ADR 0004](adr/0004-sessions-and-cookies.md).
- The WebSocket checks the session and the role when it opens. When a role, a member or a session changes, the API publishes it, and every instance checks its open connections again. The connection closes with a code that tells the browser what to do. See the [contract](contracts/collaboration.md).

## Where things are

| Folder                  | What it has                                                             |
| ----------------------- | ----------------------------------------------------------------------- |
| `apps/web/src/canvas`   | The board without a network: camera, gestures, drawing, document        |
| `apps/web/src/collab`   | Provider, copies on disk, presence, cursors, following                  |
| `apps/web/src/pages`    | Sign-in, boards, sharing                                                |
| `apps/api/src/accounts` | Users, sessions, boards and members                                     |
| `apps/api/src/realtime` | WebSocket, open boards, messages between instances, storage             |
| `apps/e2e`              | Tests with two instances and real browsers, and the latency measurement |
| `packages/shared`       | Schemas, types and constants that the web app and the API agree on      |
