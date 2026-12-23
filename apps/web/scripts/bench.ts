/** Builds the app, runs /bench.html in the installed Chrome and saves the results in docs/. */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { arch, cpus, release, totalmem, type } from 'node:os';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { build, preview } from 'vite';
import type { BenchReport } from '../src/bench/main.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const doc = fileURLToPath(new URL('../../../docs/benchmarks.md', import.meta.url));

function osName(): string {
  if (process.platform !== 'darwin') return `${type()} ${release()}`;
  return `macOS ${execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim()}`;
}

function toMarkdown(report: BenchReport, browser: string): string {
  const ms = (value: number) => value.toFixed(1);
  const rows = report.results.map(
    (r) =>
      `| ${r.elements.toLocaleString('en')} | ${r.view} | ${r.drawn.toLocaleString('en')} | ${r.fps.toFixed(0)} | ${ms(r.frameP50)} / ${ms(r.frameP95)} | ${ms(r.drawP50)} / ${ms(r.drawP95)} |`,
  );
  return [
    `- **Date:** ${new Date().toISOString().slice(0, 10)}`,
    `- **Machine:** ${cpus()[0]?.model ?? 'unknown CPU'} (${arch()}), ${Math.round(totalmem() / 2 ** 30)} GB of memory, ${osName()}`,
    `- **GPU:** ${report.gpu}`,
    `- **Browser:** Chrome ${browser}`,
    `- **Display:** ${report.refreshRate.toFixed(0)} Hz measured, device pixel ratio ${report.pixelRatio}`,
    '',
    '| Elements | View | Drawn per frame | FPS | Frame p50 / p95 (ms) | Draw p50 / p95 (ms) |',
    '| ---: | --- | ---: | ---: | ---: | ---: |',
    ...rows,
    '',
    '| Gesture | FPS | Frame p50 / p95 (ms) | Release (ms) |',
    '| --- | ---: | ---: | ---: |',
    ...report.gestures.map(
      (g) =>
        `| ${g.gesture} | ${g.fps.toFixed(0)} | ${ms(g.frameP50)} / ${ms(g.frameP95)} | ${ms(g.release)} |`,
    ),
  ].join('\n');
}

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
  if (!process.argv.includes('--dry-run')) {
    const marked = /(<!-- results:start -->)[\s\S]*(<!-- results:end -->)/;
    const current = readFileSync(doc, 'utf8');
    if (!marked.test(current)) throw new Error(`Missing the results markers in ${doc}`);
    writeFileSync(doc, current.replace(marked, `$1\n\n${markdown}\n\n$2`));
    execFileSync('pnpm', ['exec', 'biome', 'format', '--write', doc], { cwd: root });
    console.log(`\nSaved in ${doc}`);
  }
} finally {
  await browser.close();
  await server.close();
}
