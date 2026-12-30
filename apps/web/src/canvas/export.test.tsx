import type { BoardSettings, CanvasElement } from '@canvasly/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { stubCanvas } from '../test-canvas.ts';
import { arrow, rectangle, sticky, text } from '../test-elements.ts';
import { BoardDocument } from './document.ts';
import { CanvasEngine } from './engine.ts';
import { exportBoard, exportFailure, fileName, pngScale } from './export.ts';
import { ExportNotice } from './export-notice.tsx';

let toBlob: ReturnType<typeof vi.fn<(canvas: HTMLCanvasElement) => Blob | null>>;
let downloads: { name: string; file: Blob }[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  const context = stubCanvas({ width: 800, height: 600 });
  Object.assign(context, { getImageData: () => ({ data: [255, 255, 255, 255] }) });
  toBlob = vi.fn(() => new Blob(['png'], { type: 'image/png' }));
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    done,
  ) {
    done(toBlob(this));
  });
  downloads = [];
  let file = new Blob();
  URL.createObjectURL = vi.fn((blob: Blob) => {
    file = blob;
    return 'blob:file';
  });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push({ name: this.download, file });
  });
  document.title = 'Plans – Canvasly';
});

afterEach(() => {
  cleanup();
  exportFailure.setState(null, true);
  vi.useRealTimers();
});

function open(elements: CanvasElement[], readOnly = false, settings: Partial<BoardSettings> = {}) {
  const layers = {
    root: document.createElement('div'),
    scene: document.createElement('canvas'),
    overlay: document.createElement('canvas'),
  };
  const engine = new CanvasEngine(new BoardDocument(elements, undefined, settings), layers, {
    readOnly,
  });
  onTestFinished(() => engine.destroy());
  return engine;
}

async function exportedSvg(engine: CanvasEngine) {
  await exportBoard(engine, 'svg');
  const file = downloads.at(-1)?.file;
  if (!file) throw new Error(exportFailure.getState() ?? 'No file');
  const reader = new FileReader();
  const read = new Promise((resolve) => reader.addEventListener('load', resolve));
  reader.readAsText(file);
  await read;
  return new DOMParser().parseFromString(String(reader.result), 'image/svg+xml').documentElement;
}

const note = (id: string, z: number, x = 0) => ({ ...sticky, id, z, x, text: id });
const texts = (svg: Element) => [...svg.querySelectorAll('text')].map((line) => line.textContent);

test('a viewer exports the whole board in paint order, with a margin', async () => {
  const engine = open([note('top', 2), note('bottom', 1, 300)], true);
  const svg = await exportedSvg(engine);
  expect(texts(svg)).toEqual(['bottom', 'top']);
  // The notes, half of a stroke and the margin.
  expect(svg.getAttribute('viewBox')).toBe('-21 -21 442 92');
  expect(downloads[0]?.name).toBe('Plans – Canvasly.svg');
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:file');
});

test('a board without a background is exported in the light theme, whatever is on screen', async () => {
  const theme = document.createElement('style');
  theme.textContent = `
    :root { --forge-color-bg-canvas: #000001; --forge-color-fg-default: #fffffe; }
    [data-theme="light"] { --forge-color-bg-canvas: #fffffd; --forge-color-fg-default: #000002; }
  `;
  document.head.append(theme);
  onTestFinished(() => theme.remove());
  const svg = await exportedSvg(open([{ ...text, text: 'Plan' }]));
  expect(svg.querySelector('rect')?.getAttribute('fill')).toBe('#fffffd');
  expect(svg.querySelector('text')?.getAttribute('fill')).toBe('#000002');
  expect(document.querySelector('[data-theme]')).toBeNull();
});

test('exports only the selection, with its arrows where they are on the board', async () => {
  const target = { ...rectangle, id: 'target', x: 300, y: 0 };
  const engine = open([target, { ...arrow, start: { x: 0, y: 25 }, endBinding: 'target' }]);
  engine.selectAll();
  engine.store.setState({ selection: new Set(['arrow']) });
  const paths = (await exportedSvg(engine)).querySelectorAll('path');
  expect(paths).toHaveLength(1);
  // It stops before the rectangle, and not at the `end` that is stored.
  expect(paths[0]?.getAttribute('d')).toMatch(/^M0 25L296 25M/);
});

test('counts what is typed in an open text editor', async () => {
  const engine = open([{ ...text, text: 'before' }]);
  engine.selectAll();
  engine.editSelection();
  engine.updateText('typed');
  expect(texts(await exportedSvg(engine))).toEqual(['typed']);
  expect(engine.store.getState().editing).not.toBeNull();
});

test.each([
  ['sans', ['JetBrains Mono']],
  ['hand', ['Patrick Hand', 'JetBrains Mono']],
  ['mono', ['JetBrains Mono']],
] as const)('a board in %s with code has each font once', async (font, families) => {
  vi.stubGlobal('fetch', async () => new Response('font'));
  const { fill: _fill, stroke: _stroke, ...box } = rectangle;
  const code = {
    ...box,
    type: 'code',
    text: 'go();',
    fontSize: 16,
    language: 'typescript',
    theme: 'dark',
  } as const;
  const svg = await exportedSvg(open([code], false, { font }));
  const rules = svg.querySelector('style')?.textContent ?? '';
  const names = [...rules.matchAll(/font-family:"([^"]+)"/g)].map(([, name]) => name);
  // Two files for each: the common letters, and the others.
  expect(names).toEqual(families.flatMap((family) => [family, family]));
});

test('makes the PNG smaller until the browser can', async () => {
  const engine = open([rectangle]);
  toBlob.mockReturnValueOnce(null);
  await exportBoard(engine, 'png');
  // The rectangle is 100 by 50, plus half of a stroke and the margin.
  expect(toBlob.mock.calls.map(([{ width, height }]) => [width, height])).toEqual([
    [284, 184],
    [142, 92],
  ]);
  expect(downloads).toMatchObject([{ name: 'Plans – Canvasly.png' }]);
  expect(exportFailure.getState()).toBeNull();
});

test.each([
  [{ width: 1_000, height: 1_000 }, 2],
  [{ width: 32_768, height: 10 }, 0.5],
  [{ width: 16_384, height: 16_384 }, 0.5],
])('a PNG of %j has scale %d', ({ width, height }, scale) => {
  expect(pngScale({ minX: 0, minY: 0, maxX: width, maxY: height })).toBeCloseTo(scale);
});

test('says why there is no file, until it is dismissed or an export works', async () => {
  const engine = open([rectangle, { ...rectangle, id: 'far', x: 1e9 }]);
  const onDismiss = vi.fn();
  render(<ExportNotice onDismiss={onDismiss} />);
  await act(() => exportBoard(engine, 'png'));
  expect(screen.getByRole('alert').textContent).toMatch(/too large for a PNG.*SVG/);
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(onDismiss).toHaveBeenCalledOnce();

  toBlob.mockImplementation(() => {
    throw new Error('Canvas is tainted');
  });
  engine.store.setState({ selection: new Set(['rectangle']) });
  await act(() => exportBoard(engine, 'png'));
  expect(screen.getByRole('alert').textContent).toMatch(/^Could not export the board/);
  expect(downloads).toEqual([]);

  await act(() => exportBoard(engine, 'svg'));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(downloads).toHaveLength(1);
});

test('does not make a file with infinite sizes', async () => {
  const engine = open([
    { ...rectangle, x: -1.7e308 },
    { ...rectangle, id: 'far', x: 1.7e308 },
  ]);
  await exportBoard(engine, 'svg');
  expect(downloads).toEqual([]);
  expect(exportFailure.getState()).toContain('too large');
});

test.each([
  ['Q1/Q2: "plans" – Canvasly', 'Q1-Q2- -plans- – Canvasly.png'],
  ['../.hidden', '-.hidden.png'],
  ['a\u202Egnp.exe\n', 'agnp.exe.png'],
  [' ... ', 'board.png'],
  ['🎨'.repeat(100), `${'🎨'.repeat(60)}.png`],
])('the title %j becomes a safe file name', (title, name) => {
  expect(fileName(title, 'png')).toBe(name);
});
