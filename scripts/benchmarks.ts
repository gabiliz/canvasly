/** What the benchmarks of every package share: who measured, and where the numbers go. */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { arch, cpus, release, totalmem, type } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const doc = fileURLToPath(new URL('../docs/benchmarks.md', import.meta.url));

function osName(): string {
  if (process.platform !== 'darwin') return `${type()} ${release()}`;
  return `macOS ${execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim()}`;
}

/** The first lines of every result. */
export const dateAndMachine = () => [
  `- **Date:** ${new Date().toISOString().slice(0, 10)}`,
  `- **Machine:** ${cpus()[0]?.model ?? 'unknown CPU'} (${arch()}), ${Math.round(totalmem() / 2 ** 30)} GB of memory, ${osName()}`,
];

/** Replaces what is between the `<name>:start` and `<name>:end` comments in docs/benchmarks.md. */
export function saveResults(name: string, markdown: string): void {
  const marked = new RegExp(`(<!-- ${name}:start -->)[\\s\\S]*(<!-- ${name}:end -->)`);
  const current = readFileSync(doc, 'utf8');
  if (!marked.test(current)) throw new Error(`Missing the ${name} markers in ${doc}`);
  writeFileSync(doc, current.replace(marked, `$1\n\n${markdown}\n\n$2`));
  execFileSync('pnpm', ['exec', 'biome', 'format', '--write', doc], { cwd: root });
  console.log(`\nSaved in ${doc}`);
}
