# Benchmarks

## Rendering and gestures (main thread)

The target is 60 FPS with 5,000 elements.

<!-- results:start -->

- **Date:** 2026-12-23
- **Machine:** Apple M2 Pro (arm64), 16 GB of memory, macOS 26.6.2
- **GPU:** ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Pro, Unspecified Version)
- **Browser:** Chrome 159.0.8154.113
- **Display:** 120 Hz measured, device pixel ratio 2

| Elements | View       | Drawn per frame | FPS | Frame p50 / p95 (ms) | Draw p50 / p95 (ms) |
| -------: | ---------- | --------------: | --: | -------------------: | ------------------: |
|    1,000 | everything |           1,000 | 120 |            8.3 / 9.3 |           1.0 / 1.4 |
|    5,000 | everything |           5,000 | 119 |            8.3 / 9.3 |           2.5 / 3.0 |
|   10,000 | everything |          10,000 | 118 |            8.3 / 9.2 |           5.1 / 5.7 |
|    1,000 | 100%       |              40 | 120 |            8.3 / 9.3 |           0.2 / 0.4 |
|    5,000 | 100%       |              37 | 120 |            8.3 / 9.3 |           0.2 / 0.4 |
|   10,000 | 100%       |              41 | 120 |            8.3 / 9.2 |           0.1 / 0.3 |

| Gesture                               | FPS | Frame p50 / p95 (ms) | Release (ms) |
| ------------------------------------- | --: | -------------------: | -----------: |
| move one, 5,000 elements on the board | 120 |            8.3 / 9.2 |          2.4 |
| move all, 5,000 elements in view      | 120 |            8.3 / 9.3 |         26.4 |
| marquee, 5,000 elements in view       | 120 |            8.3 / 9.3 |          1.3 |

<!-- results:end -->

### How to repeat it

```bash
pnpm bench
```

It builds the app, opens the installed Google Chrome in a window for about 40 seconds, and replaces the results above. Add `--dry-run` to only print them. Leave the window alone while it runs, plug the computer in and close heavy programs. For another browser, run `pnpm --filter @canvasly/web build`, then `pnpm --filter @canvasly/web exec vite preview` and open `/bench.html`.

### What it measures

- The scene is generated from a fixed seed: one third each of rectangles, ellipses and arrows, on a 1280 × 720 canvas at the display's pixel ratio.
- The camera pans and zooms on every frame, so every frame is a full redraw. Each row is 4 seconds, after a warm-up of 0.5 seconds.
- **View "everything"** fits the whole scene on screen. Culling removes nothing, so this is the worst case.
- **View "100%"** is the normal zoom level, where culling skips almost everything.
- **Frame** is the time between two frames. The browser never goes above the display's refresh rate, so FPS stops there even when there is time left.
- **Draw** is the JavaScript time per frame: finding the visible elements, sorting them and issuing the canvas commands. The browser rasterizes afterwards, and a slow raster shows up in the frame time only.
- The first table calls the renderer directly, so it leaves out React and pointer events.
- **Gestures** use the whole engine, with one simulated pointer event per frame for 2 seconds: input, state machine, preview, both canvases and, on release, the document. React is left out.
- **Release** is the one-off cost of saving the gesture in the Yjs document as one undo step.

### What we learned

- **`closePath` on a big path is slow.** Moving 5,000 selected elements ran at 25 FPS at first. A profile showed 35 of the 42 ms per frame inside `closePath`, because the outlines of the selection share one path and each call takes longer as the path grows. Ending each outline with `lineTo` instead brought it to 120 FPS (2026-12-23, same machine as above).

## Sync latency between two people

How long an edit takes to show up for someone else, when each person is connected to a different API instance.

<!-- latency:start -->

- **Date:** 2026-12-23
- **Machine:** Apple M2 Pro (arm64), 16 GB of memory, macOS 26.6.2
- **Browser:** Chromium 161.0.8219.4, headless
- **API, Postgres and Redis:** in Docker (OrbStack 29.8.2, 10 CPUs)

| Edits | p50 (ms) | p95 (ms) | Slowest (ms) |
| ----: | -------: | -------: | -----------: |
|   400 |      8.7 |     12.0 |         34.3 |

<!-- latency:end -->

### How to repeat it

```bash
pnpm bench:latency
```

It needs Docker and takes about a minute. It starts the same services as the end-to-end tests, measures and replaces the results above.

### What it measures

- The built app runs in two headless browser contexts, with two users. Each has its own web server (Vite), which passes everything on to its own API instance.
- One person duplicates an element. The time starts with the key press, and ends when the other person's page has the new element in its document and its element count changed. Painting the next frame is not included.
- The path is browser → web server → instance 1 → Redis → instance 2 → web server → browser.
- The edits are 100 to 150 ms apart, so each one is sent at once. During a drag the app sends at most every 50 ms, which adds up to 50 ms of waiting that is not in these numbers.
- Everything runs on one computer. A real network adds its own delay, and these numbers only show what the software adds.
