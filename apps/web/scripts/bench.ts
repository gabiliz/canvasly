/** Builds the app, runs /bench.html in the installed Chrome and saves the results in docs/. */
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { build, preview } from 'vite';
import { dateAndMachine, saveResults } from '../../../scripts/benchmarks.ts';
import type { BenchReport, BenchResult } from '../src/bench/main.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

const ms = (value: number) => value.toFixed(1);
const range = (p50: number, p95: number) => `${ms(p50)} / ${ms(p95)}`;

const HEADERS =
  'Drawing in | FPS | Frame p95 (ms) | Main thread p50 / p95 (ms) | Draw p50 (ms) | Request to drawn p50 / p95 (ms)';
const cells = (r: BenchResult) =>
  `${r.name} | ${r.rendering} | ${r.fps.toFixed(0)} | ${ms(r.frameP95)} | ${range(r.mainP50, r.mainP95)} | ${ms(r.drawP50)} | ${range(r.latencyP50, r.latencyP95)}`;

const toMarkdown = (report: BenchReport, browser: string) =>
  [
    ...dateAndMachine(),
    `- **GPU:** ${report.gpu}`,
    `- **Browser:** Chrome ${browser}`,
    `- **Display:** ${report.refreshRate} Hz measured, device pixel ratio ${report.pixelRatio}`,
    '',
    `| Elements | ${HEADERS} |`,
    '| --- | --- | ---: | ---: | ---: | ---: | ---: |',
    ...report.views.map((result) => `| ${cells(result)} |`),
    '',
    `| Gesture | ${HEADERS} | Release (ms) |`,
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...report.gestures.map((result) => `| ${cells(result)} | ${ms(result.release)} |`),
  ].join('\n');

await build({ root, logLevel: 'warn' });
const server = await preview({ root, preview: { port: 4174, strictPort: true } });
const browser = await chromium.launch({
  channel: 'chrome',
  // Needs a real window: headless Chrome has no display to keep up with.
  headless: false,
  args: [
    '--window-size=1400,1000',
    // Otherwise Chrome slows the page down when another window covers it.
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
  ],
});
try {
  // `viewport: null` keeps the display's own pixel ratio.
  const page = await browser.newPage({ viewport: null });
  page.on('pageerror', (error) => console.error(error));
  await page.goto('http://localhost:4174/bench.html');
  await page.waitForFunction(() => window.benchReport, undefined, { timeout: 90_000 });
  const report = await page.evaluate(() => window.benchReport);
  if (!report) throw new Error('The benchmark did not finish');
  const markdown = toMarkdown(report, browser.version());
  console.log(markdown);
  if (!process.argv.includes('--dry-run')) saveResults('results', markdown);
} finally {
  await browser.close();
  await server.close();
}
