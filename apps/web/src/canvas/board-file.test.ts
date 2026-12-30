import { type CanvasElement, MAX_MESSAGE_BYTES } from '@canvasly/shared';
import { expect, test, vi } from 'vitest';
import { arrow, elbow, ellipse, frame, rectangle, sticky, text } from '../test-elements.ts';
import {
  BoardFileError,
  MAX_FILE_BYTES,
  MAX_UPDATE_BYTES,
  readBoardFile,
  serializeBoard,
  updateSize,
} from './board-file.ts';
import { LOOKS } from './looks.ts';

const settings = LOOKS.mat.settings;
const boardFile = (elements: readonly unknown[], more: object = {}) =>
  new Blob([JSON.stringify({ type: 'canvasly/board', version: 1, settings, elements, ...more })]);

test('reads what was saved, in paint order', async () => {
  const elements: CanvasElement[] = [
    { ...text, z: 3, locked: true },
    { ...rectangle, z: 1, groupId: 'g', text: 'Login', color: '#dc2626', fontSize: 28 },
    { ...ellipse, z: 2, groupId: 'g', text: '' },
    {
      ...arrow,
      z: 4,
      startBinding: 'rectangle',
      endBinding: 'ellipse',
      text: 'yes',
      color: 'auto',
      fontSize: 14,
    },
  ];
  const content = serializeBoard(elements, settings);
  expect(JSON.parse(content)).toMatchObject({ type: 'canvasly/board', version: 1 });
  const board = await readBoardFile(new Blob([content]));
  expect(board.elements).toEqual([...elements].sort((a, b) => a.z - b.z));
  expect(board.settings).toEqual(settings);
  expect(board.leftOut).toBe(0);
});

test.each([
  ['text', 'hello'],
  ['JSON that is something else', '{"a":1}'],
  ['the clipboard', '{"type":"canvasly/elements","elements":[]}'],
  ['no version', '{"type":"canvasly/board","elements":[]}'],
  ['no elements', '{"type":"canvasly/board","version":1}'],
  ['nothing', ''],
  ['very deep JSON', '['.repeat(100_000)],
])('%s is not a Canvasly file', async (_, content) => {
  await expect(readBoardFile(new Blob([content]))).rejects.toThrow('not a Canvasly file');
});

test('a newer version is not opened, whatever it has', async () => {
  const file = boardFile([], { version: 2, elements: 'something new' });
  await expect(readBoardFile(file)).rejects.toThrow('newer version');
});

test.each([
  ['no elements', []],
  ['only elements that are not valid', [{ type: 'image' }, null, 7]],
])('a file with %s has nothing in it', async (_, elements) => {
  await expect(readBoardFile(boardFile(elements))).rejects.toThrow('nothing in it');
});

test('leaves out what is not valid, repeated ids and numbers that are too large', async () => {
  const board = await readBoardFile(
    boardFile([
      rectangle,
      { ...ellipse, id: 'rectangle' },
      { ...ellipse, width: -1 },
      { ...sticky, x: 1e300 },
      { ...text, height: 1e13 },
      { ...arrow, end: { x: 1.7e308, y: 0 } },
      { ...arrow, id: 'bent', points: [{ x: 0, y: -1e200 }] },
      { type: 'video', id: 'video' },
    ]),
  );
  expect(board.elements).toEqual([rectangle]);
  expect(board.leftOut).toBe(7);
});

test('settings that are not valid count as missing', async () => {
  const some = await readBoardFile(
    boardFile([rectangle], { settings: { font: 'comic', lines: 'sketch' } }),
  );
  expect(some.settings).toMatchObject({ font: 'sans', lines: 'sketch' });
  const none = await readBoardFile(boardFile([rectangle], { settings: 'dark' }));
  expect(none.settings).toMatchObject({ font: 'sans', background: 'auto' });
});

test('does not read a file that is too large', async () => {
  const text = vi.fn();
  const file = { size: MAX_FILE_BYTES + 1, text } as unknown as Blob;
  await expect(readBoardFile(file)).rejects.toThrow(BoardFileError);
  await expect(readBoardFile(file)).rejects.toThrow('too large');
  expect(text).not.toHaveBeenCalled();
});

const notes = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    ...sticky,
    id: `${index}`,
    text: 'a'.repeat(10_000),
  }));

test('refuses what would not fit in one message', async () => {
  expect(MAX_UPDATE_BYTES).toBeLessThan(MAX_MESSAGE_BYTES);
  const fits = await readBoardFile(boardFile(notes(400)));
  expect(updateSize(fits)).toBeLessThanOrEqual(MAX_UPDATE_BYTES);
  await expect(readBoardFile(boardFile(notes(430)))).rejects.toThrow('too large');
});

test('right angles are in the file, and one that only a newer version knows is not used', async () => {
  const bent = { ...elbow, bend: 0.5, points: [{ x: 1, y: 2 }] };
  const again = { ...bent, id: 'again', z: 1, route: null };
  const board = await readBoardFile(new Blob([serializeBoard([bent, again], settings)]));
  expect(board.elements).toEqual([bent, again]);
  const newer = await readBoardFile(boardFile([{ ...bent, route: 'metro' }]));
  expect(newer.leftOut).toBe(0);
  const { route: _route, ...rest } = bent;
  expect(newer.elements).toEqual([rest]);
});

test('frames are in the file with their names, and so is who is in them', async () => {
  const elements: CanvasElement[] = [
    frame,
    { ...frame, id: 'unnamed', name: undefined, z: 1 },
    { ...rectangle, z: 2, frameId: 'frame' },
    { ...text, z: 3, frameId: null },
  ];
  const { elements: read, leftOut } = await readBoardFile(
    new Blob([serializeBoard(elements, settings)]),
  );
  expect(read).toEqual(JSON.parse(JSON.stringify(elements)));
  expect(leftOut).toBe(0);
});

test('a frame in a frame or in a group is only a frame', async () => {
  const { elements } = await readBoardFile(
    boardFile([{ ...frame, frameId: 'other', groupId: 'g', name: 7 }]),
  );
  const { name: _, ...unnamed } = frame;
  expect(elements).toEqual([unnamed]);
});
