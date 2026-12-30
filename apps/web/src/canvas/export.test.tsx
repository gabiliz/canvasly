import type { BoardSettings, CanvasElement } from '@canvasly/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { stubCanvas } from '../test-canvas.ts';
import { arrow, elbow, frame, rectangle, sticky, text } from '../test-elements.ts';
import { CanvasView } from './canvas-view.tsx';
import { COMMANDS, isEnabled } from './commands.ts';
import { BoardDocument } from './document.ts';
import { arrowPoints } from './elements.ts';
import { CanvasEngine } from './engine.ts';
import {
  boardNotice,
  boardOpened,
  exportBoard,
  fileName,
  openBoard,
  pngScale,
  saveBoard,
} from './export.ts';
import { BoardNotice } from './export-notice.tsx';
import { LOOKS } from './looks.ts';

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
  boardNotice.setState(null, true);
  boardOpened.setState(null, true);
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
  if (!file) throw new Error(boardNotice.getState() ?? 'No file');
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

test('a frame alone is exported with all of its content, and nothing else from there', async () => {
  const engine = open([
    { ...frame, z: 0 },
    { ...note('in', 1, 350), frameId: 'frame' },
    note('over', 2, 100),
    { ...note('far', 3, 900), frameId: 'frame' },
  ]);
  engine.select(['frame']);
  const svg = await exportedSvg(engine);
  expect(texts(svg)).toEqual(['Login', 'in']);
  // The name above, and the note that passes the border.
  const [x, y, width, height] = (svg.getAttribute('viewBox') ?? '').split(' ').map(Number);
  expect([x, y].every((edge) => (edge ?? 0) < 0)).toBe(true);
  expect(y).toBeLessThanOrEqual(-44);
  expect((x ?? 0) + (width ?? 0)).toBeGreaterThanOrEqual(470);
  expect((y ?? 0) + (height ?? 0)).toBeGreaterThanOrEqual(320);
  engine.select(['frame', 'over']);
  expect(texts(await exportedSvg(engine))).toEqual(['Login', 'in', 'over']);
});

test('opening a file with frames on a board that has some keeps each content apart', async () => {
  const elements: CanvasElement[] = [
    { ...frame, z: 0 },
    { ...rectangle, z: 1, frameId: 'frame' },
  ];
  const file = await savedFile(open(elements));
  const target = open(elements);
  await openBoard(target, file, signal);
  const frames = target.elements.filter(({ type }) => type === 'frame');
  const boxes = target.elements.filter(({ type }) => type === 'rectangle');
  expect(frames).toHaveLength(2);
  expect(boxes.map(({ frameId }) => frameId)).toEqual(frames.map(({ id }) => id));
  target.undo();
  expect(target.elements).toHaveLength(2);
});

test.each([
  ['the whole board', ['from', 'to', 'elbow']],
  ['only the arrow', ['elbow']],
])('right angles are the same in a PNG, in an SVG and on the screen: %s', async (_, selected) => {
  // So close to each other that the arrow goes under them, which it only knows from the two.
  const from = { ...rectangle, id: 'from' };
  const engine = open([from, { ...from, id: 'to', x: 110 }, { ...elbow, z: 1 }]);
  engine.store.setState({ selection: new Set(selected) });
  const path = arrowPoints(engine.elementOnScreen('elbow') as typeof elbow);
  expect(path).toHaveLength(4);

  const svg = await exportedSvg(engine);
  const line = `M${path.map(({ x, y }) => `${x} ${y}`).join('L')}`;
  const drawn = [...svg.querySelectorAll('path')].map((each) => each.getAttribute('d') ?? '');
  expect(drawn.at(-1)?.startsWith(line)).toBe(true);
  // The line goes lower than its ends, and nothing of it is cut.
  const [, top = 0, , height = 0] = svg.getAttribute('viewBox')?.split(' ').map(Number) ?? [];
  expect(top + height).toBe(70 + 1 + 20);

  const context = document.createElement('canvas').getContext('2d') as unknown as {
    lineTo: ReturnType<typeof vi.fn>;
  };
  context.lineTo.mockClear();
  await exportBoard(engine, 'png');
  const reached = context.lineTo.mock.calls.map(([x, y]) => ({ x, y }));
  expect(reached.slice(0, 3)).toEqual(path.slice(1));
  expect(toBlob.mock.calls.at(-1)?.[0].height).toBe(2 * height);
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
  expect(boardNotice.getState()).toBeNull();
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
  render(<BoardNotice onDismiss={onDismiss} />);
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
  expect(boardNotice.getState()).toContain('too large');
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

const signal = new AbortController().signal;

async function savedFile(engine: CanvasEngine): Promise<Blob> {
  saveBoard(engine);
  const file = downloads.at(-1)?.file;
  if (!file) throw new Error(boardNotice.getState() ?? 'No file');
  return file;
}

/** Without what a copy is given anew: its ids, its place in the order and the ids of its group and its frame. */
function withoutIds(elements: readonly CanvasElement[]) {
  const index = new Map(elements.map((element, position) => [element.id, position]));
  return elements.map((element) => ({
    ...element,
    id: index.get(element.id),
    z: 0,
    ...(element.groupId && { groupId: 'group' }),
    ...(element.frameId && { frameId: index.get(element.frameId) }),
    ...(element.type === 'arrow' && {
      startBinding: index.get(element.startBinding ?? ''),
      endBinding: index.get(element.endBinding ?? ''),
    }),
  }));
}

const SAVED: CanvasElement[] = [
  { ...frame, z: 0 },
  { ...rectangle, z: 1, groupId: 'g', locked: true },
  { ...rectangle, id: 'other', z: 2, x: 300, groupId: 'g' },
  { ...arrow, z: 3, startBinding: 'rectangle', endBinding: 'other' },
  { ...sticky, z: 4, y: 200, frameId: 'frame' },
  { ...text, z: 5, y: 400, opacity: 0.5 },
];

test('a saved board comes back the same on an empty one, as one step to undo', async () => {
  const { settings } = LOOKS.mat;
  const source = open(SAVED, true, settings);
  const file = await savedFile(source);
  expect(downloads[0]?.name).toBe('Plans – Canvasly.canvasly');

  const target = open([]);
  const before = target.store.getState().settings;
  await openBoard(target, file, signal);
  expect(withoutIds(target.elements)).toEqual(withoutIds(source.elements));
  expect(target.store.getState().settings).toEqual(source.store.getState().settings);
  expect(boardOpened.getState()).toBe(SAVED.length);
  expect(boardNotice.getState()).toBeNull();

  target.undo();
  expect(target.elements).toEqual([]);
  expect(target.store.getState().settings).toEqual(before);
  expect(target.store.getState().canUndo).toBe(false);
});

test('saves what is in the document, and not what is being typed', async () => {
  const engine = open([{ ...text, text: 'before' }]);
  engine.selectAll();
  engine.editSelection();
  engine.updateText('typed');
  const content = await (await savedFile(engine)).text();
  expect(content).toContain('before');
  expect(content).not.toContain('typed');
});

test('says so when the saved board is too large to open again', async () => {
  const notes = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      ...sticky,
      id: `${index}`,
      text: 'a'.repeat(10_000),
    }));
  await openBoard(open([]), await savedFile(open(notes(400))), signal);
  expect(boardNotice.getState()).toBeNull();
  const file = await savedFile(open(notes(430)));
  expect(boardNotice.getState()).toContain('Saved the board, but the file is too large to open');
  await openBoard(open([]), file, signal);
  expect(boardNotice.getState()).toContain('It is too large to open.');
});

test('opening adds to a board that has something', async () => {
  const engine = open([rectangle]);
  const file = await savedFile(open([sticky, text]));
  await openBoard(engine, file, signal);
  await openBoard(engine, file, signal);
  expect(engine.elements).toHaveLength(5);
  expect(engine.elements[0]).toEqual(rectangle);
});

test('a viewer can save, and cannot open', async () => {
  const viewer = open([rectangle], true);
  const command = (id: string) => {
    const found = COMMANDS.find((each) => each.id === id);
    if (!found) throw new Error(id);
    return isEnabled(found, viewer.store.getState());
  };
  expect([command('save-file'), command('open-file')]).toEqual([true, false]);
  await openBoard(viewer, await savedFile(open([sticky])), signal);
  expect(viewer.elements).toEqual([rectangle]);
  expect(boardOpened.getState()).toBeNull();
});

const content = (elements: unknown[], version = 1) =>
  new Blob([JSON.stringify({ type: 'canvasly/board', version, elements })]);

test.each([
  ['is not one of ours', new Blob(['<b>hello</b>']), 'It is not a Canvasly file.'],
  ['is from the future', content([rectangle], 2), 'It is from a newer version'],
  ['is empty', content([]), 'It has nothing in it'],
  [
    'is too large',
    content(
      Array.from({ length: 500 }, (_, index) => ({
        ...sticky,
        id: `${index}`,
        text: 'a'.repeat(10_000),
      })),
    ),
    'It is too large to open.',
  ],
])('a file that %s says why, and changes nothing', async (_, file, reason) => {
  const engine = open([rectangle]);
  render(<BoardNotice onDismiss={() => {}} />);
  await act(() => openBoard(engine, file, signal));
  expect(screen.getByRole('alert').textContent).toContain(`Could not open the file. ${reason}`);
  expect(engine.elements).toEqual([rectangle]);
  expect(engine.store.getState().canUndo).toBe(false);
});

test('opens what is valid and says how much was left out', async () => {
  const engine = open([]);
  const file = content([rectangle, { type: 'video' }, { ...rectangle, x: 5 }]);
  await openBoard(engine, file, signal);
  expect(engine.elements).toHaveLength(1);
  expect(boardNotice.getState()).toBe(
    'Opened the file, but left out 2 elements that are not valid.',
  );
});

test('a file that is read after the board is gone does nothing', async () => {
  const engine = open([]);
  const gone = new AbortController();
  const opening = openBoard(engine, content([rectangle]), gone.signal);
  gone.abort();
  await opening;
  expect(engine.elements).toEqual([]);
  expect(boardNotice.getState()).toBeNull();
});

test.each([
  [[sticky], '1 element added'],
  [[sticky, text], '2 elements added'],
])('the command asks for a file, also twice, and says %j', async (elements, message) => {
  const board = new BoardDocument([]);
  const { container } = render(<CanvasView document={board} />);
  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('No file input');
  expect(input.accept).toBe('.canvasly');
  const ask = vi.spyOn(input, 'click').mockImplementation(() => {});
  const file = content(elements);
  for (const times of [1, 2]) {
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    fireEvent.change(screen.getByRole('combobox', { name: 'Search for a command' }), {
      target: { value: 'Open a file' },
    });
    await act(async () => fireEvent.click(screen.getByRole('option', { name: 'Open a file' })));
    expect(ask).toHaveBeenCalledTimes(times);
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => {
      fireEvent.change(input);
    });
    await vi.waitFor(() => expect(board.elements.size).toBe(times * elements.length));
    expect(input.value).toBe('');
    await vi.waitFor(() =>
      expect(screen.getAllByRole('status').map((each) => each.textContent?.trim())).toContain(
        message,
      ),
    );
  }
});
