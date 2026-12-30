import type { CanvasElement } from '@canvasly/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import { stubCanvas } from '../test-canvas.ts';
import { rectangle } from '../test-elements.ts';
import { CanvasView } from './canvas-view.tsx';
import { COMMANDS, isEnabled } from './commands.ts';
import { BoardDocument } from './document.ts';
import { CanvasEngine } from './engine.ts';
import { copyImage, exportBoard, imageCopied, imageFailure } from './export.ts';
import { COPIED_DURATION, ImageNotice } from './export-notice.tsx';

/** What was put on the clipboard. */
let copied: Promise<Blob>[];
let write: ReturnType<typeof vi.fn<(items: ClipboardItem[]) => Promise<void>>>;
let toBlob: ReturnType<typeof vi.fn<(canvas: HTMLCanvasElement) => Blob | null>>;

beforeEach(() => {
  const context = stubCanvas({ width: 800, height: 600 });
  Object.assign(context, { getImageData: () => ({ data: [255, 255, 255, 255] }) });
  toBlob = vi.fn(() => new Blob(['png'], { type: 'image/png' }));
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    done,
  ) {
    done(toBlob(this));
  });
  copied = [];
  vi.stubGlobal(
    'ClipboardItem',
    class {
      constructor(items: Record<string, Promise<Blob>>) {
        copied.push(items['image/png'] as Promise<Blob>);
      }
    },
  );
  // As a browser does: it takes the item at once, and the image when it is made.
  write = vi.fn(async () => {
    await copied.at(-1);
  });
  setClipboard({ write });
});

afterEach(() => {
  cleanup();
  imageFailure.setState(null, true);
  imageCopied.setState(false, true);
  Reflect.deleteProperty(navigator, 'clipboard');
  vi.useRealTimers();
});

function setClipboard(value: unknown) {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value });
}

function open(elements: CanvasElement[] = [rectangle], readOnly = false) {
  const layers = {
    root: document.createElement('div'),
    scene: document.createElement('canvas'),
    overlay: document.createElement('canvas'),
  };
  const engine = new CanvasEngine(new BoardDocument(elements), layers, { readOnly });
  onTestFinished(() => engine.destroy());
  return engine;
}

const two = [rectangle, { ...rectangle, id: 'far', x: 900 }];
/** The canvases that PNGs were made from. */
const sizes = () => toBlob.mock.calls.map(([{ width, height }]) => [width, height]);

test('asks for the clipboard during the click, with a promise of the image', async () => {
  const done = copyImage(open());
  // Safari refuses the call when something was waited for before it.
  expect(write).toHaveBeenCalledOnce();
  expect(copied[0]).toBeInstanceOf(Promise);
  await done;
  expect((await copied[0])?.type).toBe('image/png');
  expect(imageFailure.getState()).toBeNull();
  expect(imageCopied.getState()).toBe(true);
});

test('copies the same image that the export makes, of the selection or of everything', async () => {
  const engine = open(two);
  URL.createObjectURL = vi.fn(() => 'blob:file');
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  await copyImage(engine);
  await exportBoard(engine, 'png');
  engine.store.setState({ selection: new Set(['far']) });
  await copyImage(engine);
  // With half of a stroke and the margin, at twice the size.
  expect(sizes()).toEqual([
    [2084, 184],
    [2084, 184],
    [284, 184],
  ]);
});

test('a viewer has the command, which needs something on the board', async () => {
  const command = COMMANDS.find(({ id }) => id === 'copy-image');
  if (!command) throw new Error('No command');
  expect(command.label).toBe('Copy as image');
  expect(command.shortcuts).toEqual([]);
  expect(isEnabled(command, open([], true).store.getState())).toBe(false);
  const viewer = open([rectangle], true);
  expect(isEnabled(command, viewer.store.getState())).toBe(true);
  await copyImage(viewer);
  expect(imageCopied.getState()).toBe(true);
});

describe('says why there is no copy', () => {
  test.each<[string, () => void, RegExp]>([
    ['without a clipboard, as without https', () => setClipboard(undefined), /cannot copy images/],
    ['without ClipboardItem', () => vi.stubGlobal('ClipboardItem', undefined), /cannot copy/],
    [
      'when the browser does not take a promise',
      () =>
        vi.stubGlobal(
          'ClipboardItem',
          class {
            constructor() {
              throw new TypeError('Not a Blob');
            }
          },
        ),
      /cannot copy images/,
    ],
    [
      'when the browser does not allow it',
      () => write.mockRejectedValue(new DOMException('Denied', 'NotAllowedError')),
      /did not allow it/,
    ],
    [
      'when the browser fails in another way',
      () => write.mockRejectedValue(new DOMException('Lost', 'DataError')),
      /Something went wrong/,
    ],
  ])('%s', async (_, arrange, reason) => {
    arrange();
    await copyImage(open());
    expect(imageFailure.getState()).toMatch(/^Could not copy the image\./);
    expect(imageFailure.getState()).toMatch(reason);
    expect(imageCopied.getState()).toBe(false);
  });

  test('when the image is too large, whatever the browser says about it', async () => {
    write.mockImplementation(async () => {
      await copied.at(-1)?.catch(() => {
        throw new DOMException('No data', 'NotAllowedError');
      });
    });
    await copyImage(open([rectangle, { ...rectangle, id: 'far', x: 1e9 }]));
    expect(imageFailure.getState()).toMatch(/too large for a PNG/);
  });
});

test('the notice says that it was copied, for a while, and then why it was not', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const engine = open();
  render(<ImageNotice onDismiss={() => {}} />);
  await act(() => copyImage(engine));
  expect(screen.getByText('Image copied')).toBeDefined();
  act(() => {
    vi.advanceTimersByTime(COPIED_DURATION);
  });
  expect(screen.queryByText('Image copied')).toBeNull();

  await act(() => copyImage(engine));
  write.mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
  await act(() => copyImage(engine));
  expect(screen.queryByText('Image copied')).toBeNull();
  expect(screen.getByRole('alert').textContent).toMatch(/did not allow/);
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a screen reader hears about the copy, from the palette of a viewer', async () => {
  render(<CanvasView document={new BoardDocument([rectangle])} readOnly />);
  fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
  fireEvent.keyDown(window, { key: 'k', metaKey: true });
  const search = await screen.findByRole('combobox', { name: 'Search for a command' });
  fireEvent.change(search, { target: { value: 'Copy as image' } });
  await act(async () => {
    fireEvent.click(await screen.findByRole('option', { name: 'Copy as image' }));
  });
  expect(write).toHaveBeenCalledOnce();
  const said = screen.getAllByRole('status').map((status) => status.textContent);
  expect(said).toContain('Image copied');
});
