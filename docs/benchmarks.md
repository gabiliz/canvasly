# Benchmarks

## Rendering (milestone 1, main thread)

The target is 60 FPS with 5,000 elements.

<!-- results:start -->

- **Date:** 2026-12-23
- **Machine:** Apple M2 Pro (arm64), 16 GB of memory, macOS 26.6.2
- **GPU:** ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Pro, Unspecified Version)
- **Browser:** Chrome 159.0.8154.113
- **Display:** 120 Hz measured, device pixel ratio 2

| Elements | View       | Drawn per frame | FPS | Frame p50 / p95 (ms) | Draw p50 / p95 (ms) |
| -------: | ---------- | --------------: | --: | -------------------: | ------------------: |
|    1,000 | everything |           1,000 | 120 |            8.3 / 9.3 |           1.1 / 1.3 |
|    5,000 | everything |           5,000 | 120 |            8.3 / 8.7 |           2.5 / 2.9 |
|   10,000 | everything |          10,000 | 120 |            8.3 / 9.0 |           4.9 / 5.2 |
|    1,000 | 100%       |              40 | 120 |            8.3 / 9.3 |           0.2 / 0.8 |
|    5,000 | 100%       |              37 | 120 |            8.3 / 9.3 |           0.2 / 0.8 |
|   10,000 | 100%       |              41 | 120 |            8.3 / 9.3 |           0.2 / 0.6 |

<!-- results:end -->

### How to repeat it

```bash
pnpm bench
```

It builds the app, opens the installed Google Chrome in a window for about 30 seconds, and replaces the results above. Add `--dry-run` to only print them. Leave the window alone while it runs, plug the computer in and close heavy programs. For another browser, run `pnpm --filter @canvasly/web build`, then `pnpm --filter @canvasly/web exec vite preview` and open `/bench.html`.

### What it measures

- The scene is generated from a fixed seed: one third each of rectangles, ellipses and arrows, on a 1280 × 720 canvas at the display's pixel ratio.
- The camera pans and zooms on every frame, so every frame is a full redraw. Each row is 4 seconds, after a warm-up of 0.5 seconds.
- **View "everything"** fits the whole scene on screen. Culling removes nothing, so this is the worst case.
- **View "100%"** is the normal zoom level, where culling skips almost everything.
- **Frame** is the time between two frames. The browser never goes above the display's refresh rate, so FPS stops there even when there is time left.
- **Draw** is the JavaScript time per frame: finding the visible elements, sorting them and issuing the canvas commands. The browser rasterizes afterwards, and a slow raster shows up in the frame time only.
- It calls the renderer directly, so it leaves out React, pointer events and hover.
