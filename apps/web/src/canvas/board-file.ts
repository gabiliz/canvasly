import {
  type BoardSettings,
  boardSettingsSchema,
  type CanvasElement,
  elementSchema,
} from '@canvasly/shared';
import * as Y from 'yjs';
import { z } from 'zod';
import { cloneElements } from './clipboard.ts';
import { BoardDocument } from './document.ts';
import { comparePaintOrder } from './scene.ts';

const TYPE = 'canvasly/board';
const VERSION = 1;

export const BOARD_FILE_EXTENSION = 'canvasly';

/** A larger file is not read. It is well above what fits in one change. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
/**
 * Opening is one change, which is one message, and the server closes the connection for good on one
 * over `MAX_MESSAGE_BYTES`. This leaves a margin under that.
 */
export const MAX_UPDATE_BYTES = 4 * 1024 * 1024;
/** Far beyond any real board. Sums and areas of much larger numbers can be infinite. */
const MAX_COORDINATE = 1e12;

const NOT_CANVASLY = 'It is not a Canvasly file.';
const NEWER = 'It is from a newer version of Canvasly. Reload the page and try again.';
const EMPTY = 'It has nothing in it that can be opened.';
const TOO_LARGE = 'It is too large to open.';

/** Its message is for the person. */
export class BoardFileError extends Error {}

export interface BoardFile {
  readonly elements: readonly CanvasElement[];
  readonly settings: BoardSettings;
  /** How many elements of the file were not valid. */
  readonly leftOut: number;
}

export function serializeBoard(elements: Iterable<CanvasElement>, settings: BoardSettings): string {
  return JSON.stringify({
    type: TYPE,
    version: VERSION,
    settings,
    elements: [...elements].sort(comparePaintOrder),
  });
}

const headerSchema = z.object({
  type: z.literal(TYPE),
  version: z.number().int().positive(),
});

/** A file comes from anywhere. Throws `BoardFileError` when there is nothing to open. */
export async function readBoardFile(file: Blob): Promise<BoardFile> {
  if (file.size > MAX_FILE_BYTES) throw new BoardFileError(TOO_LARGE);
  const content = parseJson(await file.text());
  const header = headerSchema.safeParse(content);
  if (!header.success) throw new BoardFileError(NOT_CANVASLY);
  // What a newer version has in it can be anything.
  if (header.data.version > VERSION) throw new BoardFileError(NEWER);
  const { elements: entries, settings } = content as { elements?: unknown; settings?: unknown };
  if (!Array.isArray(entries)) throw new BoardFileError(NOT_CANVASLY);

  const elements = new Map<string, CanvasElement>();
  for (const entry of entries) {
    const { data } = elementSchema.safeParse(entry);
    if (data && !elements.has(data.id) && isWithinReach(data)) elements.set(data.id, data);
  }
  if (elements.size === 0) throw new BoardFileError(EMPTY);
  const board = {
    elements: [...elements.values()],
    // Each setting that is not valid counts as missing, and so do all of them without an object.
    settings: boardSettingsSchema.safeParse(settings).data ?? boardSettingsSchema.parse({}),
    leftOut: entries.length - elements.size,
  };
  if (updateSize(board) > MAX_UPDATE_BYTES) throw new BoardFileError(TOO_LARGE);
  return board;
}

/** Whether `readBoardFile` would take a file that was just made from this board, for its size. */
export function opensAgain(file: Blob, board: Omit<BoardFile, 'leftOut'>): boolean {
  return file.size <= MAX_FILE_BYTES && updateSize(board) <= MAX_UPDATE_BYTES;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new BoardFileError(NOT_CANVASLY);
  }
}

function isWithinReach(element: CanvasElement): boolean {
  const numbers =
    element.type === 'arrow'
      ? [element.start, element.end, ...(element.points ?? [])].flatMap(({ x, y }) => [x, y])
      : [element.x, element.y, element.width, element.height];
  if (element.type === 'freehand') for (const { x, y } of element.points) numbers.push(x, y);
  return numbers.every((value) => Math.abs(value) <= MAX_COORDINATE);
}

/** Of the change that opening would make, measured in a document of its own. */
export function updateSize({ elements, settings }: Omit<BoardFile, 'leftOut'>): number {
  const doc = new Y.Doc();
  // Moved by a fraction, because numbers with one take the most room, and the copies can move.
  const copies = cloneElements(elements, { x: 0.1, y: 0.1 }, 0, true);
  new BoardDocument([], doc).changeSettings(settings, copies);
  const size = Y.encodeStateAsUpdate(doc).byteLength;
  doc.destroy();
  return size;
}
