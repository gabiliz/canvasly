/** Measures how long an edit takes to reach someone on the other instance. See docs/benchmarks.md. */
import { execFileSync } from 'node:child_process';
import { dateAndMachine, saveResults } from '../../../scripts/benchmarks.ts';
import { expect, test } from '../people.ts';

const SAMPLES = 400;
/** The first edits run code that the browser has not optimized yet. */
const WARM_UP = 20;

test('sync latency', async ({ arrive, browser }) => {
  const ana = await (await arrive('Ana', 0)).register();
  const bruno = await (await arrive('Bruno', 1)).register();
  const boardId = await ana.createBoard([bruno, 'editor']);
  await Promise.all([ana.open(boardId), bruno.open(boardId)]);
  await ana.draw({ x: 300, y: 300 });
  await bruno.expectElements(1);
  // Off the board, so that no cursor travels with the edits.
  await ana.page.mouse.move(640, 0);

  const total = WARM_UP + SAMPLES;
  // Each page has its own clock, so both are set by the one of the computer. `Date.now` only has
  // milliseconds, but the moment when it changes is exact.
  const setClock = () => {
    const start = Date.now();
    let now = start;
    while (now === start) now = Date.now();
    const offset = now - performance.now();
    Object.assign(window, { clock: () => offset + performance.now() });
  };
  await Promise.all([ana.page.evaluate(setClock), bruno.page.evaluate(setClock)]);

  const arrivals = bruno.page.evaluate(
    (count) =>
      new Promise<number[]>((resolve) => {
        const { clock } = window as unknown as { clock: () => number };
        const label = [...document.querySelectorAll('p')].find((node) =>
          node.textContent?.endsWith('elements on the board'),
        );
        if (!label) throw new Error('Missing the element count');
        const times: number[] = [];
        new MutationObserver((_, observer) => {
          const index = Number.parseInt(label.textContent ?? '', 10) - 2;
          times[index] = clock();
          if (index < count - 1) return;
          observer.disconnect();
          resolve(times);
        }).observe(label, { characterData: true, childList: true, subtree: true });
      }),
    total,
  );
  const departures = await ana.page.evaluate(async (count) => {
    const { clock } = window as unknown as { clock: () => number };
    const press = (key: string) =>
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true }),
      );
    const times: number[] = [];
    press('a');
    for (let index = 0; index < count; index++) {
      times.push(clock());
      // The copy becomes the selection, so each press adds one element.
      press('d');
      // Not a fixed rhythm, which could always hit the same moment of a frame.
      await new Promise((resolve) => setTimeout(resolve, 100 + Math.random() * 50));
    }
    return times;
  }, total);

  const received = await arrivals;
  const latencies = departures
    .map((departure, index) => (received[index] ?? Number.NaN) - departure)
    .slice(WARM_UP)
    .sort((a, b) => a - b);
  // Two edits that arrived together would leave a hole.
  expect(latencies.every((latency) => latency > 0)).toBe(true);
  expect(latencies).toHaveLength(SAMPLES);

  const percentile = (share: number) =>
    (latencies[Math.ceil(share * SAMPLES) - 1] ?? Number.NaN).toFixed(1);
  const docker = execFileSync(
    'docker',
    ['info', '--format', '{{.OperatingSystem}} {{.ServerVersion}}, {{.NCPU}} CPUs'],
    { encoding: 'utf8' },
  ).trim();
  const markdown = [
    ...dateAndMachine(),
    `- **Browser:** Chromium ${browser.version()}, headless`,
    `- **API, Postgres and Redis:** in Docker (${docker})`,
    '',
    '| Edits | p50 (ms) | p95 (ms) | Slowest (ms) |',
    '| ---: | ---: | ---: | ---: |',
    `| ${SAMPLES} | ${percentile(0.5)} | ${percentile(0.95)} | ${percentile(1)} |`,
  ].join('\n');
  console.log(markdown);
  saveResults('latency', markdown);
});
