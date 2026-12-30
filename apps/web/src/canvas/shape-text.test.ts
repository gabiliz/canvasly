import {
  type CanvasElement,
  type EllipseElement,
  elementSchema,
  type RectangleElement,
  type StickyElement,
} from '@canvasly/shared';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import * as Y from 'yjs';
import { z } from 'zod';
import { stubCanvas } from '../test-canvas.ts';
import { ellipse, rectangle, sticky } from '../test-elements.ts';
import { BoardDocument } from './document.ts';
import { describeElement } from './element-labels.ts';
import { boxCorners, type ShapeElement } from './elements.ts';
import { CanvasEngine } from './engine.ts';
import { toSvg } from './export-svg.ts';
import type { Size } from './geometry.ts';
import { drawScene } from './renderer.ts';
import { Scene } from './scene.ts';
import { withStyle } from './styles.ts';
import { type MeasureText, shapeText, textArea, visibleLines, withText } from './text.ts';

/** Text in shapes, through everything that it meets. */

/** Every character is as wide as half of the size, which is 10 for the usual one. */
const measure: MeasureText = (line, fontSize) => (line.length * fontSize) / 2;
const box: RectangleElement = { ...rectangle, id: 'box', width: 200, height: 100 };
const oval: EllipseElement = { ...ellipse, id: 'oval', width: 200, height: 100 };
const diamond: RectangleElement = { ...box, id: 'diamond', shape: 'diamond' };
const SHAPES: [string, ShapeElement][] = [
  ['rectangle', box],
  ['ellipse', oval],
  ['diamond', diamond],
];
const LONG = 'one two three four five six seven eight nine ten eleven twelve';

const isInside = (shape: ShapeElement, x: number, y: number) => {
  const dx = Math.abs(x - shape.x - shape.width / 2) / (shape.width / 2);
  const dy = Math.abs(y - shape.y - shape.height / 2) / (shape.height / 2);
  if (shape.type === 'ellipse') return dx * dx + dy * dy <= 1;
  return shape.shape === 'diamond' ? dx + dy <= 1 : Math.max(dx, dy) <= 1;
};

describe('where the text goes', () => {
  test('the area is the part that belongs to the shape, less the padding', () => {
    expect(textArea(box)).toEqual({ width: 184, height: 84 });
    expect(textArea(diamond)).toEqual({ width: 84, height: 34 });
    expect(textArea(oval).width).toBeCloseTo(200 / Math.SQRT2 - 16);
    expect(textArea(oval).height).toBeCloseTo(100 / Math.SQRT2 - 16);
  });

  test.each(SHAPES)('centered in both directions, in a %s', (_, shape) => {
    const text = shapeText({ ...shape, x: 30, y: 40, text: 'Hi' }, measure);
    expect(text).toMatchObject({ lines: ['Hi'], x: 130, y: 90 - 12.5, height: 25, isCut: false });
  });

  test.each(SHAPES)('a %s grows from its corner until all of the text is inside', (_, shape) => {
    for (const text of ['Hi', LONG, `${LONG}\n\n${LONG}`, 'x'.repeat(80)])
      for (const rotation of [0, 1]) {
        const turned = { ...shape, rotation };
        const next = withText(turned, text, measure);
        const { x, y, width, height, isCut } = shapeText(next, measure);
        expect(isCut).toBe(false);
        for (const side of [x - width / 2, x + width / 2])
          for (const end of [y, y + height]) expect(isInside(next, side, end)).toBe(true);
        const [before] = boxCorners(turned);
        const [after] = boxCorners(next);
        expect(after.x).toBeCloseTo(before.x);
        expect(after.y).toBeCloseTo(before.y);
      }
  });

  test('grows only as much as it needs, and never gets smaller', () => {
    expect(withText(box, 'Hi', measure)).toEqual({ ...box, text: 'Hi' });
    const tall = withText(box, 'a\nb\nc\nd\ne', measure);
    expect(tall).toEqual({ ...box, text: 'a\nb\nc\nd\ne', height: 5 * 25 + 16 });
    expect(withText(tall, 'a', measure)).toMatchObject({ width: 200, height: 141 });
  });

  test('a tiny shape gets wide enough for a few letters, and not only one in each line', () => {
    for (const [, shape] of SHAPES) {
      const tiny = { ...shape, width: 8, height: 8 };
      const next = withText(tiny, 'Hello wonderful world', measure);
      // Three times the size of the text, which here is 6 letters.
      expect(shapeText(next, measure).lines).toEqual(['Hello', 'wonder', 'ful', 'world']);
      expect(next.height).toBeLessThan(250);
      // One letter needs no more than its own width.
      expect(withText(tiny, '1', measure).width).toBeLessThan(55);
    }
  });

  test('a shape without text never changes size', () => {
    const tiny = { ...box, width: 8, height: 8 };
    expect(withText(tiny, '', measure)).toEqual({ ...tiny, text: '' });
    expect(withStyle(tiny, { fontSize: 36 }, measure)).toMatchObject({ width: 8, height: 8 });
  });

  test('another size of the text makes the shape grow', () => {
    const next = withStyle({ ...box, text: 'one two three four' }, { fontSize: 36 }, measure);
    expect(next).toMatchObject({ width: 200, height: 2 * 45 + 16, fontSize: 36 });
  });

  test('in a shape that is too small, the text starts at the top of its area', () => {
    const small = { ...box, height: 40, text: LONG };
    const text = shapeText(small, measure);
    expect(text).toMatchObject({ y: 8, isCut: true });
    expect(visibleLines(small, text)).toEqual(text.lines.slice(0, 2));
    // Also when there is no room for the padding, or for anything.
    for (const [, shape] of SHAPES)
      for (const side of [0, 4, 12]) {
        const { y } = shapeText({ ...shape, text: LONG, width: side, height: side }, measure);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(side / 2);
      }
  });

  test('a space at the end counts, as in the text field', () => {
    expect(shapeText({ ...box, text: 'a ' }, measure).lines).toEqual(['a ']);
    expect(shapeText({ ...box, text: `${'x'.repeat(18)}  ` }, measure).lines).toEqual([
      'x'.repeat(18),
    ]);
  });
});

interface Line {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly fontSize: number;
  readonly color: string;
  readonly align: string;
}

const COLORS = { textColor: '#0000aa', background: '#ffffff' };

/** What a canvas gets: every line, and how often something was clipped. */
function paintedLines(elements: CanvasElement[], sketch = false) {
  const calls: [string, ...unknown[]][] = [];
  const state: Record<string, unknown> = { textAlign: 'start' };
  const lines: Line[] = [];
  const context = new Proxy(state, {
    get: (_, name: string) => {
      if (name in state) return state[name];
      return (...values: unknown[]) => {
        calls.push([name, ...values]);
        if (name === 'measureText')
          // The baseline is then exactly as far down as the size of the text.
          return sizeOf(String(state.font));
        if (name !== 'fillText') return;
        const [text, x, y] = values as [string, number, number];
        const fontSize = Number.parseFloat(String(state.font));
        const { fillStyle, textAlign } = state;
        if (text.trim() !== '')
          lines.push({ text, x, y, fontSize, color: String(fillStyle), align: String(textAlign) });
      };
    },
  });
  const sizeOf = (font: string) => {
    const size = Number.parseFloat(font);
    return { width: 0, fontBoundingBoxAscent: size, fontBoundingBoxDescent: size * 0.25 };
  };
  const prototype = HTMLCanvasElement.prototype;
  // The sheet for what is see-through.
  const getContext = vi.spyOn(prototype, 'getContext').mockReturnValue(context as never);
  vi.stubGlobal(
    'Path2D',
    class {
      moveTo() {}
      lineTo() {}
      quadraticCurveTo() {}
      bezierCurveTo() {}
      closePath() {}
    },
  );
  drawScene(
    { context: context as never, size: { width: 2_000, height: 2_000 }, pixelRatio: 1 },
    new Scene(elements, measure),
    { x: -500, y: -500, zoom: 1 },
    {
      fontFamily: 'sans-serif',
      gridColor: '#000000',
      gridMajor: false,
      look: { sketch, radius: 0, codeRadius: 0 },
      measure,
      ...COLORS,
    },
  );
  getContext.mockRestore();
  vi.unstubAllGlobals();
  // Whatever is painted next is not centered.
  expect(state.textAlign).toBe('start');
  const count = (name: string) => calls.filter(([each]) => each === name).length;
  return { lines, calls, count };
}

function exportedLines(elements: CanvasElement[], sketch = false) {
  const svg = toSvg(
    elements,
    { minX: -500, minY: -500, maxX: 1_500, maxY: 1_500 },
    {
      fontFamily: 'sans-serif',
      look: { sketch, radius: 0, codeRadius: 0 },
      fontCss: '',
      measure,
      baseline: (fontSize) => fontSize,
      codeBaseline: (fontSize) => fontSize,
      ...COLORS,
    },
  );
  const { documentElement: root } = new DOMParser().parseFromString(svg, 'image/svg+xml');
  expect(root.querySelector('parsererror')).toBeNull();
  const lines = [...root.querySelectorAll('text')].map((line): Line => {
    const number = (name: string) => Number(line.getAttribute(name));
    return {
      text: line.textContent ?? '',
      x: number('x'),
      y: number('y'),
      fontSize: number('font-size'),
      color: line.getAttribute('fill') ?? '',
      align: line.getAttribute('text-anchor') === 'middle' ? 'center' : 'start',
    };
  });
  return { root, lines };
}

describe('on the canvas and in an SVG', () => {
  const scenes: [string, CanvasElement[]][] = [
    ['a rectangle', [{ ...box, text: LONG }]],
    ['an ellipse', [{ ...oval, text: 'Yes\n\nor no' }]],
    ['a diamond of another size', [{ ...diamond, text: 'Paid?', fontSize: 28 }]],
    ['a turned one', [{ ...box, text: 'Hello', rotation: 1 }]],
    ['one that is too small', [{ ...diamond, height: 50, text: LONG }]],
    ['a see-through one', [{ ...oval, text: 'Hello', opacity: 0.5 }]],
    ['a color of its own', [{ ...box, text: 'Hello', color: '#dc2626' }]],
    ['without a fill', [{ ...box, fill: 'none', text: 'Hello' }]],
    ['a dark fill', [{ ...box, fill: '#1f2937', text: 'Hello' }]],
    [
      'several, and a note',
      [
        { ...box, text: 'a' },
        { ...sticky, z: 1 },
        { ...oval, z: 2, text: 'b' },
      ],
    ],
  ];

  test.each(scenes)('the lines are the same: %s', (_, elements) => {
    for (const sketch of [false, true]) {
      const canvas = paintedLines(elements, sketch).lines;
      const svg = exportedLines(elements, sketch).lines;
      expect(canvas.length).toBeGreaterThan(0);
      expect(svg.map(({ text }) => text)).toEqual(canvas.map(({ text }) => text));
      svg.forEach((line, index) => {
        const { x, y, ...rest } = canvas[index] as Line;
        expect(line).toMatchObject(rest);
        expect(line.x).toBeCloseTo(x, 2);
        expect(line.y).toBeCloseTo(y, 2);
      });
    }
  });

  test('automatic text can be read on the fill, or on the board without one', () => {
    const colorOn = (fill: string) =>
      exportedLines([{ ...box, fill, text: 'Hello' }]).lines.map(({ color }) => color);
    expect(colorOn('#ffffff')).toEqual(['#1f2937']);
    expect(colorOn('#1f2937')).toEqual(['#ffffff']);
    expect(colorOn('none')).toEqual([COLORS.textColor]);
  });

  test('turns with the shape', () => {
    const turned = { ...box, rotation: Math.PI / 2, text: 'Hello' };
    expect(paintedLines([turned]).calls).toContainEqual(['rotate', Math.PI / 2]);
    const line = exportedLines([turned]).root.querySelector('text');
    expect(line?.closest('[transform]')?.getAttribute('transform')).toBe('rotate(90 100 50)');
  });

  test('is cut at the outline only when it does not fit', () => {
    const fits = { ...diamond, text: 'Hello' };
    expect(paintedLines([fits]).count('clip')).toBe(0);
    expect(exportedLines([fits]).root.querySelector('clipPath')).toBeNull();
    const cut = { ...diamond, height: 40, text: LONG };
    expect(paintedLines([cut]).count('clip')).toBe(1);
    const { root } = exportedLines([cut]);
    // The diamond itself, and not its box.
    expect(root.querySelector('clipPath path')?.getAttribute('d')).toBe(
      'M100 0L200 20L100 40L0 20L100 0Z',
    );
    expect(root.querySelector('text')?.closest('[clip-path]')).not.toBeNull();
  });

  test('without text, nothing is different', () => {
    for (const [, shape] of SHAPES)
      for (const more of [{ text: '' }, { text: undefined }, { fontSize: 36, color: '#dc2626' }])
        for (const sketch of [false, true]) {
          const changed = { ...shape, ...more } as CanvasElement;
          expect(paintedLines([changed], sketch).calls).toEqual(
            paintedLines([shape], sketch).calls,
          );
          expect(exportedLines([changed], sketch).root.outerHTML).toBe(
            exportedLines([shape], sketch).root.outerHTML,
          );
        }
  });

  test('a see-through shape and its text fade as one', () => {
    const hollow = { ...box, fill: 'none', opacity: 0.5 };
    expect(paintedLines([hollow]).count('drawImage')).toBe(0);
    expect(paintedLines([{ ...hollow, text: 'Hello' }]).count('drawImage')).toBe(1);
  });
});

function open(elements: CanvasElement[], readOnly = false) {
  const context = Object.assign(stubCanvas({ width: 800, height: 600 }), { drawImage: vi.fn() });
  const doc = new Y.Doc();
  const board = new BoardDocument(elements, doc);
  const overlay = document.createElement('canvas');
  const root = document.createElement('div');
  root.append(overlay);
  const layers = { root, scene: document.createElement('canvas'), overlay };
  const engine = new CanvasEngine(board, layers, { readOnly });
  onTestFinished(() => engine.destroy());
  // A place on the screen is then the same place on the board.
  engine.showView({ x: 400, y: 300, zoom: 1 });
  const send = (type: string, x: number, y: number) =>
    overlay.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, ctrlKey: true }));
  const drag = (from: [number, number], to: [number, number]) => {
    send('pointerdown', ...from);
    send('pointermove', ...to);
    send('pointerup', ...to);
  };
  const editing = () => engine.store.getState().editing;
  const write = (id: string, text: string) => {
    engine.editElement(id);
    engine.updateText(text);
    engine.finishEditing();
  };
  /** What is really in the document, and not how this version reads it. */
  const saved = (id: string) => (doc.getMap('elements').get(id) as Y.Map<unknown>).toJSON();
  const selection = () => [...engine.store.getState().selection];
  /** Changes the board as someone else, who has the same elements. */
  const other = (change: (theirs: BoardDocument) => void) => {
    const theirDoc = new Y.Doc();
    Y.applyUpdate(theirDoc, Y.encodeStateAsUpdate(doc));
    change(new BoardDocument([], theirDoc));
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(theirDoc), 'other');
  };
  return { board, context, doc, drag, editing, engine, other, saved, selection, send, write };
}

describe('writing in a shape', () => {
  test('a double click, Enter and the list of elements open it, and one step saves it', () => {
    const { board, editing, engine, saved, selection, send } = open([box]);
    send('dblclick', 100, 50);
    expect(editing()?.id).toBe('box');
    engine.updateText('Login');
    engine.finishEditing();
    expect(saved('box')).toEqual({ ...box, text: 'Login' });
    expect(selection()).toEqual(['box']);
    engine.undo();
    expect(saved('box')).toEqual(box);
    expect(board.canUndo).toBe(false);
    engine.editSelection();
    expect(editing()?.id).toBe('box');
    engine.finishEditing();
    engine.editElement('box');
    expect(editing()?.id).toBe('box');
  });

  test('inside of a shape without a fill, unless something else is there', () => {
    const hollow = { ...box, fill: 'none' };
    const { editing, engine, send } = open([
      { ...oval, id: 'under', x: 120, y: 40, width: 40, height: 40, z: -1 },
      hollow,
    ]);
    send('dblclick', 60, 50);
    expect(editing()?.id).toBe('box');
    engine.finishEditing();
    engine.select([]);
    send('dblclick', 140, 60);
    expect(editing()?.id).toBe('under');
    engine.finishEditing();
    send('dblclick', 400, 300);
    expect(editing()).toBeNull();
  });

  test('not for locked ones or viewers', () => {
    const attempt = ({ editing, engine, send }: ReturnType<typeof open>) => {
      send('dblclick', 100, 50);
      engine.select(['box']);
      engine.editSelection();
      engine.editElement('box');
      engine.updateText('Mine');
      expect(editing()).toBeNull();
    };
    attempt(open([{ ...box, locked: true }]));
    attempt(open([{ ...box, fill: 'none', locked: true }]));
    attempt(open([box], true));
  });

  test('drawing one does not open it', () => {
    const { drag, editing, engine } = open([]);
    engine.setTool('rectangle');
    drag([10, 10], [200, 100]);
    expect(editing()).toBeNull();
  });

  test('closing it without typing writes nothing, also when the text no longer fits', () => {
    for (const element of [box, { ...box, height: 20, text: LONG }, { ...box, text: ' ' }]) {
      const { board, doc, engine } = open([element]);
      const before = Y.encodeStateAsUpdate(doc);
      engine.editElement('box');
      engine.finishEditing();
      engine.editElement('box');
      engine.updateText(`${element.text ?? ''}more`);
      engine.updateText(element.text ?? '');
      engine.finishEditing();
      expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
      expect(board.canUndo).toBe(false);
      expect(engine.elementOnScreen('box')).toEqual(element);
    }
  });

  test('an empty text never deletes the shape, and only spaces are an empty text', () => {
    const { board, engine, saved, write } = open([{ ...box, text: 'Login' }]);
    write('box', '');
    expect(saved('box')).toEqual({ ...box, text: '' });
    engine.undo();
    write('box', ' \n ');
    expect(saved('box')).toEqual({ ...box, text: '' });
    const never = open([box]);
    never.write('box', '  ');
    expect(never.saved('box')).toEqual(box);
    expect(never.board.canUndo).toBe(false);
    expect(board.elements.size).toBe(1);
  });

  test('it grows while typing, and what was only typed on the way does not count', () => {
    const { engine, saved } = open([box]);
    engine.editElement('box');
    engine.updateText('a\nb\nc\nd\ne');
    expect(engine.elementOnScreen('box')).toMatchObject({ height: 141 });
    engine.updateText('');
    engine.finishEditing();
    expect(saved('box')).toEqual(box);
    engine.editElement('box');
    engine.updateText('a\nb\nc\nd\ne');
    engine.finishEditing();
    // The size and the one of its text belong together.
    expect(saved('box')).toEqual({ ...box, text: 'a\nb\nc\nd\ne', height: 141, fontSize: 20 });
  });

  test('resizing keeps the size of the text, and does not grow back', () => {
    const { drag, engine, saved } = open([{ ...box, text: LONG }]);
    engine.select(['box']);
    drag([200, 100], [120, 40]);
    expect(saved('box')).toEqual({ ...box, text: LONG, width: 120, height: 40, fontSize: 20 });
    // Without text, only what changed is written.
    const plain = open([{ ...box, x: 0 }]);
    plain.engine.select(['box']);
    plain.drag([200, 50], [150, 50]);
    expect(plain.saved('box')).toEqual({ ...box, width: 150 });
  });

  test('the text itself can be clicked, dragged and moved over, without a fill', () => {
    const { drag, saved, selection, send } = open([{ ...box, fill: 'none', text: 'Hello' }]);
    // The text is from 75 to 125 across, and from 37.5 to 62.5 down.
    drag([60, 50], [60, 50]);
    expect(selection()).toEqual([]);
    drag([100, 50], [130, 70]);
    expect(selection()).toEqual(['box']);
    expect(saved('box')).toMatchObject({ x: 30, y: 20 });
    send('pointermove', 0, 0);
  });

  test('a double click on one of a group opens only that one, and they move with their text', () => {
    const one = { groupId: 'one' };
    const { drag, editing, engine, saved, selection, send } = open([
      { ...box, ...one, text: 'Login' },
      { ...oval, ...one, y: 200 },
    ]);
    send('dblclick', 100, 250);
    expect(editing()?.id).toBe('oval');
    engine.updateText('Start');
    engine.finishEditing();
    expect(selection().sort()).toEqual(['box', 'oval']);
    drag([100, 50], [110, 60]);
    expect(saved('box')).toMatchObject({ x: 10, y: 10, text: 'Login' });
    expect(saved('oval')).toMatchObject({ x: 10, y: 210, text: 'Start' });
  });

  test('what was chosen for the text is for the next shape of the same kind', () => {
    const { board, engine, saved, write } = open([
      { ...box, text: 'Login' },
      { ...oval, z: 1 },
    ]);
    engine.selectAll();
    engine.setStyle({ fontSize: 28, color: '#dc2626' });
    // The other one has no text, so there was nothing to choose for it.
    expect(saved('oval')).toEqual({ ...oval, z: 1 });
    const add = (tool: 'rectangle' | 'ellipse') => {
      engine.setTool(tool);
      engine.addInMiddle();
      return [...board.elements.values()].at(-1) as ShapeElement;
    };
    expect(add('ellipse')).not.toHaveProperty('fontSize');
    const next = add('rectangle');
    expect(next).toMatchObject({ fontSize: 28, color: '#dc2626' });
    write(next.id, 'Hi');
    expect(saved(next.id)).toMatchObject({ text: 'Hi', fontSize: 28 });
  });
});

describe('writing while someone else changes the shape', () => {
  test('it moves, and the text goes with it', () => {
    const { engine, other, saved } = open([box]);
    engine.editElement('box');
    engine.updateText('Mine');
    other((theirs) => theirs.change([{ ...box, x: 50, fill: '#ff0000' }]));
    expect(engine.store.getState().editing).toMatchObject({ x: 50, text: 'Mine' });
    engine.finishEditing();
    expect(saved('box')).toEqual({ ...box, x: 50, fill: '#ff0000', text: 'Mine' });
  });

  test('their text shows when I did not type, and mine wins when I did', () => {
    const { board, engine, other, saved } = open([box]);
    engine.editElement('box');
    other((theirs) => theirs.change([{ ...box, text: 'Theirs' }]));
    expect(engine.store.getState()).toMatchObject({
      editing: { text: 'Theirs' },
      hasTyped: false,
    });
    engine.finishEditing();
    expect(board.canUndo).toBe(false);
    engine.editElement('box');
    engine.updateText('Mine');
    other((theirs) => theirs.change([{ ...box, text: 'Again' }]));
    engine.finishEditing();
    expect(saved('box')).toMatchObject({ text: 'Mine' });
  });

  test('a lock closes it and keeps what was typed, also an empty text', async () => {
    for (const typed of ['Mine', '']) {
      const { engine, other, saved } = open([{ ...box, text: 'Before' }]);
      engine.editElement('box');
      engine.updateText(typed);
      other((theirs) => theirs.change([{ ...box, text: 'Before', locked: true }]));
      await Promise.resolve();
      expect(engine.store.getState().editing).toBeNull();
      expect(saved('box')).toEqual({ ...box, text: typed, locked: true });
    }
  });

  test('a deletion closes it', () => {
    const { board, engine, other } = open([box]);
    engine.editElement('box');
    engine.updateText('Mine');
    other((theirs) => theirs.change([], ['box']));
    expect(engine.store.getState().editing).toBeNull();
    expect(board.elements.size).toBe(0);
  });
});

describe('another font', () => {
  const tooSmall = { ...box, width: 60, height: 41, text: 'one two' };
  const fontLoaded = () => new Promise((resolve) => setTimeout(resolve));

  test('measures the shapes with text again in the same step, and leaves the others', async () => {
    const plain = { ...oval, width: 8, height: 8 };
    const { board, engine, saved } = open([tooSmall, plain, { ...diamond, width: 8, text: '' }]);
    engine.changeSettings({ font: 'hand' });
    await fontLoaded();
    expect(board.settings.font).toBe('hand');
    expect(saved('box')).toEqual({ ...tooSmall, height: 66, fontSize: 20 });
    expect(saved('oval')).toEqual(plain);
    expect(saved('diamond')).toEqual({ ...diamond, width: 8, text: '' });
    engine.undo();
    expect(saved('box')).toEqual(tooSmall);
    expect(board.canUndo).toBe(false);
  });

  test('a file from a board with another font is measured again', () => {
    const { board, engine } = open([oval]);
    const { settings } = board;
    engine.importBoard([tooSmall], settings);
    expect([...board.elements.values()].at(-1)).toMatchObject({ height: 41 });
    engine.importBoard([tooSmall, { ...diamond, width: 8 }], { ...settings, font: 'hand' });
    const [first, second] = [...board.elements.values()].slice(-2);
    expect(first).toMatchObject({ height: 66 });
    expect(second).toMatchObject({ width: 8 });
  });

  test('chosen by someone else while I type, the shape has the size for it', () => {
    const { engine, other, saved } = open([{ ...box, width: 60, height: 41 }]);
    engine.editElement('box');
    engine.updateText('one two');
    const { font } = engine.store.getState();
    other((theirs) => theirs.changeSettings({ font: 'hand' }));
    expect(engine.store.getState().font).not.toBe(font);
    expect(engine.store.getState().editing).toMatchObject({ text: 'one two' });
    engine.finishEditing();
    expect(saved('box')).toMatchObject({ text: 'one two', height: 66 });
  });
});

test('a screen reader says the text of a shape, and nothing about one that is empty', () => {
  const say = (more: object) => describeElement({ ...box, ...more }, new Map());
  expect(say({ text: ' Log\nin ' })).toBe('Rectangle “Log in”');
  expect(describeElement({ ...diamond, text: 'Paid?' }, new Map())).toBe('Diamond “Paid?”');
  for (const more of [{}, { text: '' }, { text: '  ' }, { text: undefined }])
    expect(say(more)).toBe('Rectangle');
  expect(describeElement({ ...sticky, text: '' }, new Map())).toBe('Sticky note, empty');
});

describe('old boards and old tabs', () => {
  test('opening a board, receiving changes and undoing them writes nothing', () => {
    const { doc, engine, other } = open([box, { ...oval, text: LONG, height: 20 }, sticky]);
    let written = 0;
    doc.on('update', (_, origin) => {
      if (origin !== 'other') written++;
    });
    const before = Y.encodeStateAsUpdate(doc);
    engine.zoomToFit();
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
    other((theirs) => {
      theirs.change([{ ...box, text: LONG, width: 10 }]);
      theirs.undo();
      theirs.change([{ ...box, text: LONG, width: 10 }]);
      theirs.changeSettings({ font: 'hand' });
    });
    expect(written).toBe(0);
  });

  test('a tab from before does not delete the text when it moves or paints the shape', async () => {
    vi.resetModules();
    vi.doMock('@canvasly/shared', async (original) => {
      const shared = await original<typeof import('@canvasly/shared')>();
      const schemas = shared.elementSchema.options.map((schema) => {
        const { text, color, fontSize, ...older } = schema.unwrap().shape as z.ZodRawShape;
        const isWritable = ['rectangle', 'ellipse'].some(
          (type) => older.type instanceof z.ZodLiteral && older.type.value === type,
        );
        if (isWritable && !(text && color && fontSize)) throw new Error('Nothing to leave out');
        return isWritable ? z.object(older) : schema;
      });
      return { ...shared, elementSchema: z.union(schemas) };
    });
    onTestFinished(() => {
      vi.doUnmock('@canvasly/shared');
      vi.resetModules();
    });
    const { BoardDocument: OldDocument } = await import('./document.ts');
    const written = { ...box, text: 'Login', color: '#dc2626', fontSize: 28 };
    const { doc, saved } = open([written]);
    const old = new OldDocument([], doc);
    const shown = () => old.elements.get('box') as RectangleElement;
    expect(shown()).toEqual(box);
    old.change([{ ...shown(), x: 70 }]);
    old.change([{ ...shown(), fill: '#ff0000' }]);
    old.change([{ ...shown(), width: 50 }]);
    expect(shown()).not.toHaveProperty('text');
    expect(saved('box')).toEqual({ ...written, x: 70, fill: '#ff0000', width: 50 });
  });

  test('a value that this version does not know leaves the shape', () => {
    const next = { ...box, text: 7, color: 'rainbow', fontSize: -1 };
    expect(elementSchema.parse(next)).toEqual(box);
    // And nothing in the code sees something that is not a string.
    const parsed = elementSchema.parse(next);
    expect(describeElement(parsed, new Map())).toBe('Rectangle');
    expect(exportedLines([parsed]).lines).toEqual([]);
  });
});

test('notes are as they were: they grow only down, and keep what was typed on the way', () => {
  const note: StickyElement = { ...sticky, width: 132, height: 100 };
  const { engine, saved } = open([note]);
  engine.editElement('sticky');
  engine.updateText('a\nb\nc\nd');
  engine.updateText('a');
  engine.finishEditing();
  const size: Size = saved('sticky') as Size;
  expect(size).toMatchObject({ width: 132, height: 132 });
});
