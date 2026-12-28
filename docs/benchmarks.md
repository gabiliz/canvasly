# Benchmarks

## Rendering and gestures: main thread and worker

The target is 60 FPS with 5,000 elements. The app draws in a worker when the browser can ([ADR 0007](adr/0007-draw-in-a-worker.md)).

<!-- results:start -->

- **Date:** 2026-12-24
- **Machine:** Apple M2 Pro (arm64), 16 GB of memory, macOS 26.6.2
- **GPU:** ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Pro, Unspecified Version)
- **Browser:** Chrome 159.0.8154.113
- **Display:** 120 Hz measured, device pixel ratio 2

| Elements                        | Drawing in | FPS | Frame p95 (ms) | Main thread p50 / p95 (ms) | Draw p50 (ms) | Request to drawn p50 / p95 (ms) |
| ------------------------------- | ---------- | --: | -------------: | -------------------------: | ------------: | ------------------------------: |
| 1,000, all in view              | main       | 119 |           10.2 |                  1.0 / 1.3 |           1.0 |                       1.0 / 1.3 |
| 1,000, all in view              | worker     | 119 |           11.7 |                  0.0 / 0.2 |           1.6 |                       1.8 / 2.4 |
| 5,000, all in view              | main       | 120 |           10.1 |                  2.6 / 2.8 |           2.6 |                       2.6 / 2.8 |
| 5,000, all in view              | worker     | 120 |           11.6 |                  0.0 / 0.1 |           3.4 |                       3.5 / 4.0 |
| 10,000, all in view             | main       | 119 |           10.4 |                  5.2 / 6.0 |           5.2 |                       5.2 / 6.0 |
| 10,000, all in view             | worker     | 120 |           10.8 |                  0.0 / 0.1 |           6.1 |                       6.5 / 9.1 |
| 20,000, all in view             | main       |  74 |           14.6 |                10.6 / 12.0 |          10.6 |                     10.6 / 12.0 |
| 20,000, all in view             | worker     |  63 |           17.1 |                  0.0 / 0.1 |          12.6 |                     20.0 / 24.5 |
| 1,000, at 100%                  | main       | 120 |           10.4 |                  0.3 / 0.5 |           0.2 |                       0.2 / 0.4 |
| 1,000, at 100%                  | worker     | 119 |           11.4 |                  0.1 / 0.2 |           0.2 |                       0.5 / 0.9 |
| 5,000, at 100%                  | main       | 119 |           10.3 |                  0.3 / 0.5 |           0.3 |                       0.3 / 0.4 |
| 5,000, at 100%                  | worker     | 120 |           11.3 |                  0.2 / 0.3 |           0.3 |                       0.6 / 1.0 |
| 10,000, at 100%                 | main       | 119 |           10.4 |                  0.3 / 0.4 |           0.2 |                       0.2 / 0.4 |
| 10,000, at 100%                 | worker     | 119 |           11.4 |                  0.2 / 0.3 |           0.3 |                       0.6 / 1.1 |
| 20,000, at 100%                 | main       | 120 |           10.6 |                  0.3 / 0.5 |           0.3 |                       0.3 / 0.4 |
| 20,000, at 100%                 | worker     | 119 |           11.3 |                  0.1 / 0.2 |           0.3 |                       0.5 / 1.0 |
| 5,000, all in view, hand-drawn  | main       | 119 |           10.6 |                  3.4 / 4.3 |           3.4 |                       3.4 / 4.3 |
| 5,000, all in view, hand-drawn  | worker     | 119 |           12.0 |                  0.0 / 0.1 |           3.8 |                       4.0 / 5.3 |
| 10,000, all in view, hand-drawn | main       |  98 |           13.2 |                  6.7 / 8.6 |           6.7 |                       6.7 / 8.6 |
| 10,000, all in view, hand-drawn | worker     |  94 |           12.9 |                  0.0 / 0.1 |           8.1 |                     14.7 / 20.6 |

| Gesture                      | Drawing in | FPS | Frame p95 (ms) | Main thread p50 / p95 (ms) | Draw p50 (ms) | Request to drawn p50 / p95 (ms) | Release (ms) |
| ---------------------------- | ---------- | --: | -------------: | -------------------------: | ------------: | ------------------------------: | -----------: |
| move one, 5,000 on the board | main       | 120 |           10.6 |                  0.4 / 0.7 |           0.2 |                       0.2 / 0.4 |          1.6 |
| move one, 5,000 on the board | worker     | 119 |           11.3 |                  0.2 / 0.4 |           0.3 |                       0.7 / 1.1 |          1.0 |
| move all, 5,000 in view      | main       | 120 |           10.4 |                  5.4 / 6.1 |           3.0 |                       3.0 / 3.5 |         19.3 |
| move all, 5,000 in view      | worker     | 111 |           11.5 |                  2.6 / 2.9 |           3.5 |                     11.5 / 15.5 |         13.9 |
| marquee, 5,000 in view       | main       | 120 |           10.4 |                  1.5 / 3.0 |           0.5 |                       0.5 / 1.1 |          1.4 |
| marquee, 5,000 in view       | worker     | 119 |           11.4 |                  1.3 / 1.9 |           0.8 |                       1.3 / 1.9 |          1.3 |

<!-- results:end -->

### How to repeat it

```bash
pnpm bench
```

It builds the app, opens the installed Google Chrome in a window for a bit over a minute, and replaces the results above. Add `--dry-run` to only print them. Leave the window alone while it runs, plug the computer in and close heavy programs. For another browser, run `pnpm --filter @canvasly/web build`, then `pnpm --filter @canvasly/web exec vite preview` and open `/bench.html`.

### What it measures

- The scene is generated from a fixed seed: one third each of rectangles, ellipses and arrows, on a 1280 × 720 canvas at the display's pixel ratio.
- Every row uses the whole engine and both canvases, and takes 2 seconds after a warm-up of 0.5 seconds. React is left out.
- **Elements:** the camera pans and zooms on every frame, so every frame is a full redraw. "All in view" is the worst case, because culling removes nothing. "Hand-drawn" uses the look with sketched lines and round corners. "At 100%" is the normal zoom level, where it skips almost everything.
- **Gesture:** one simulated pointer event per frame, through the state machine and the preview.
- **FPS** counts the frames that were drawn, on whichever thread. The browser never goes above the display's refresh rate, so it stops there even when there is time left.
- **Frame p95** is the time between two drawn frames, as the main thread learns about them.
- **Main thread** is the JavaScript time of the engine in each frame. The rest of the frame is free for input, React and merging other people's edits. With the worker, it includes copying what changed into the message.
- **Draw** is the time to find the visible elements, sort them and issue the canvas commands. The browser rasterizes afterwards, and a slow raster only shows up in the FPS.
- **Request to drawn** starts when the engine has a frame ready and ends when it was drawn, waiting included. It ends before the pixels are on the screen, which JavaScript cannot see.
- **Release** is the one-off cost of saving the gesture in the Yjs document as one undo step.

### What we learned

- **The worker does not make the board faster. It gives the main thread back.** Both draw at the refresh rate of the display up to 10,000 elements. With 5,000 elements in view, the engine keeps the main thread busy for 2.6 ms per frame when it draws there, and for less than 0.1 ms with the worker. The price is about one more millisecond until a frame is drawn.
- **Beyond what one frame can hold, the worker is slower.** With 20,000 elements in view it draws 63 frames per second, and the main thread 74. Drawing itself takes longer there, 12.6 ms instead of 10.6 ms. We did not look into why.
- **Hand-drawn lines have a price, but not up to 5,000 elements.** Each outline is drawn twice, with a wobble. With 5,000 elements in view the worker still draws 119 frames per second. With 10,000 it draws 94, instead of 120 with clean lines.
- **Small objects add up in a drag.** When arrows learned to curve, measuring one made a list of points even for a straight arrow. Moving 5,000 elements in the worker went from 2.6 to 3.5 ms per frame on the main thread, and one run dropped to 104 FPS. Straight arrows now skip the list. Measured one after the other on the same computer, the versions before and after curves are the same again: 111 to 115 FPS and 110 to 112 (2026-12-24, same machine).
- **Waiting for the next animation frame in the worker costs a whole frame.** Our first version did, as the main thread does, and took 11.2 ms from request to drawn with 5,000 elements in view. Drawing as soon as the message arrives took 3.5 ms (2026-12-24, same machine).
- **Moving everything was limited by the spatial index, not by drawing.** Each frame rebuilt it for 5,000 elements, on both threads, to search it once. Now one search after a big change looks at every element instead, and the index is built when a second search comes. In the worker this went from 89 to 115 FPS, and on the main thread the engine's time per frame went from 6.3 to 4.8 ms (2026-12-24, same machine).
- **`closePath` on a big path is slow.** Moving 5,000 selected elements ran at 25 FPS at first. A profile showed 35 of the 42 ms per frame inside `closePath`, because the outlines of the selection share one path and each call takes longer as the path grows. Ending each outline with `lineTo` instead brought it to 120 FPS (2026-12-23, same machine as above).

## Sync latency between two people

How long an edit takes to show up for someone else, when each person is connected to a different API instance.

<!-- latency:start -->

- **Date:** 2026-12-24
- **Machine:** Apple M2 Pro (arm64), 16 GB of memory, macOS 26.6.2
- **Browser:** Chromium 161.0.8219.4, headless
- **API, Postgres and Redis:** in Docker (OrbStack 29.8.2, 10 CPUs)

| Edits | p50 (ms) | p95 (ms) | Slowest (ms) |
| ----: | -------: | -------: | -----------: |
|   400 |      9.7 |     15.6 |         46.7 |

<!-- latency:end -->

### How to repeat it

```bash
pnpm bench:latency
```

It needs Docker and takes about a minute. It starts the same services as the end-to-end tests, measures and replaces the results above.

### What it measures

- The built app runs in two headless browser contexts, with two users. Each uses its own API instance, which also serves the app.
- One person duplicates an element. The time starts with the key press, and ends when the other person's page has the new element in its document and its element count changed. Painting the next frame is not included.
- The path is browser → instance 1 → Redis → instance 2 → browser.
- The edits are 100 to 150 ms apart, so each one is sent at once. During a drag the app sends at most every 50 ms, which adds up to 50 ms of waiting that is not in these numbers.
- Everything runs on one computer. A real network adds its own delay, and these numbers only show what the software adds.
