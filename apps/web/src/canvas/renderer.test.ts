import type { ArrowElement, CanvasElement } from '@canvasly/shared';
import { describe, expect, test, vi } from 'vitest';
import { stubCanvas } from '../test-canvas.ts';
import { arrow, elbow, frame, rectangle, sticky, text } from '../test-elements.ts';
import { toSvg } from './export-svg.ts';
import { drawOverlay, drawScene, type SceneStyle } from './renderer.ts';
import { Scene } from './scene.ts';
import type { Look } from './shapes.ts';

/** Draws on a board, and returns how the see-through parts were painted. */
function draw(
  elements: CanvasElement[],
  { sketch = false, size = { width: 800, height: 600 } } = {},
) {
  const context = Object.assign(stubCanvas(size), {
    drawImage: vi.fn(),
    globalAlpha: 1,
  });
  const alphas: number[] = [];
  Object.defineProperty(context, 'globalAlpha', { set: (value: number) => alphas.push(value) });
  drawScene(
    { context: context as never, size, pixelRatio: 1 },
    new Scene(elements),
    { x: -20, y: -20, zoom: 1 },
    {
      fontFamily: 'sans-serif',
      textColor: '#000000',
      gridColor: '#000000',
      gridMajor: false,
      look: { sketch, radius: 0, codeRadius: 0 },
      measure: (line) => line.length * 10,
    },
  );
  return { copies: context.drawImage.mock.calls, alphas };
}

test('what is not see-through is painted right on the board', () => {
  expect(draw([rectangle, arrow, sticky, { ...text, opacity: 1 }])).toEqual({
    copies: [],
    alphas: [],
  });
});

test('one call is see-through by itself', () => {
  const hollow = { ...rectangle, fill: 'none', opacity: 0.5 };
  const line = { ...arrow, id: 'line', endHead: 'none', dash: 'dashed', opacity: 0.25 } as const;
  const { copies, alphas } = draw([hollow, { ...line, z: 1 }, { ...arrow, z: 2, opacity: 0.75 }]);
  expect(copies).toEqual([]);
  // In paint order, and always back to 1.
  expect(alphas).toEqual([0.5, 1, 0.25, 1, 0.75, 1]);
});

test('a highlighter multiplies its own opacity', () => {
  const highlight = {
    ...rectangle,
    type: 'freehand',
    brush: 'highlighter',
    points: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
  } as const;
  expect(draw([highlight]).alphas).toEqual([0.45, 1]);
  expect(draw([{ ...highlight, opacity: 0.5 }]).alphas).toContain(0.225);
});

test('several parts are painted together first, and then copied once with the opacity', () => {
  const { copies, alphas } = draw([
    { ...rectangle, opacity: 0.5 },
    { ...sticky, z: 1, x: 200, opacity: 0.25 },
  ]);
  expect(alphas).toEqual([0.5, 0.25]);
  expect(copies).toHaveLength(2);
  const [first, second] = copies.map(([, x, y, width, height, toX, toY]) => ({
    x,
    y,
    width,
    height,
    toX,
    toY,
  }));
  // The camera is 20 away, and there is room for the line and for what a hand misses.
  expect(first).toMatchObject({ x: 0, y: 0, toX: 14, toY: 14 });
  // Next to each other on the sheet.
  expect(second?.x).toBe(first?.width);
});

test('drawn by hand, a dashed line or a head is one more part', () => {
  expect(draw([{ ...arrow, opacity: 0.5 }]).copies).toHaveLength(0);
  expect(draw([{ ...arrow, opacity: 0.5 }], { sketch: true }).copies).toHaveLength(1);
  expect(draw([{ ...arrow, dash: 'dashed', opacity: 0.5 }]).copies).toHaveLength(1);
  expect(draw([{ ...arrow, endHead: 'triangle', opacity: 0.5 }]).copies).toHaveLength(1);
});

test('only the part of the board that can be seen is copied', () => {
  const far = { ...rectangle, id: 'far', x: 5_000, opacity: 0.5 };
  const huge = { ...rectangle, width: 50_000, height: 50_000, opacity: 0.5 };
  expect(draw([far]).copies).toEqual([]);
  const [copy, ...others] = draw([huge]).copies;
  expect(others).toEqual([]);
  expect(copy?.slice(3)).toEqual([786, 586, 14, 14, 786, 586]);
});

test('an element larger than the sheet is copied in pieces that meet and do not overlap', () => {
  const large = { ...rectangle, width: 5_000, height: 3_000, opacity: 0.5 };
  const { copies, alphas } = draw([large], { size: { width: 6_000, height: 4_000 } });
  const pieces = copies.map(([, fromX, fromY, fromWidth, fromHeight, x, y, width, height]) => {
    // Each fills the sheet from its corner, and keeps its size.
    expect([fromX, fromY, fromWidth, fromHeight]).toEqual([0, 0, width, height]);
    expect(Math.max(width, height)).toBeLessThanOrEqual(2_048);
    return { x, y, right: x + width, bottom: y + height };
  });
  expect(alphas).toEqual(pieces.map(() => 0.5));
  const area = {
    x: Math.min(...pieces.map(({ x }) => x)),
    y: Math.min(...pieces.map(({ y }) => y)),
    right: Math.max(...pieces.map(({ right }) => right)),
    bottom: Math.max(...pieces.map(({ bottom }) => bottom)),
  };
  // All of the element, with its line. The camera is 20 away.
  expect(area.x).toBeLessThanOrEqual(19);
  expect(area.y).toBeLessThanOrEqual(19);
  expect(area.right).toBeGreaterThanOrEqual(5_021);
  expect(area.bottom).toBeGreaterThanOrEqual(3_021);
  // An overlap would be darker, and a gap would show the board. Every place is in one piece.
  const edges = (side: 'x' | 'y', end: 'right' | 'bottom') =>
    [...new Set(pieces.flatMap((piece) => [piece[side], piece[end]]))].sort((a, b) => a - b);
  for (const x of edges('x', 'right').slice(0, -1))
    for (const y of edges('y', 'bottom').slice(0, -1)) {
      const here = pieces.filter(
        (piece) => piece.x <= x && x < piece.right && piece.y <= y && y < piece.bottom,
      );
      expect(here).toHaveLength(1);
    }
  expect(pieces).toHaveLength(6);
});

/** Everything that a grid of 50 × 30 does to the canvas, in order. The camera is 5 from the corner. */
function drawGrid({
  zoom = 1,
  size = { width: 50, height: 30 },
  ...style
}: { zoom?: number; size?: { width: number; height: number } } & Partial<SceneStyle> = {}) {
  const log: unknown[][] = [];
  const context = new Proxy(
    {},
    {
      get:
        (_, name) =>
        (...values: unknown[]) =>
          log.push([name, ...values]),
      set: (_, name, value) => {
        log.push([name, value]);
        return true;
      },
    },
  );
  drawScene(
    { context: context as never, size, pixelRatio: 1 },
    new Scene([]),
    { x: -5, y: -5, zoom },
    {
      fontFamily: 'sans-serif',
      textColor: '#000000',
      gridColor: '#c3d3cd',
      gridMajor: false,
      look: { sketch: false, radius: 0, codeRadius: 0 },
      measure: () => 0,
      ...style,
    },
    { grid: true },
  );
  // Without what every frame starts and ends with.
  return log.slice(4, -2);
}

const SQUARES = [
  ['beginPath'],
  ...[5.5, 25.5, 45.5].flatMap((x) => [
    ['moveTo', x, 0],
    ['lineTo', x, 30],
  ]),
  ...[5.5, 25.5].flatMap((y) => [
    ['moveTo', 0, y],
    ['lineTo', 50, y],
  ]),
  ['stroke'],
];

test('a board from before the kinds of grid draws exactly what it did', () => {
  const start = [
    ['strokeStyle', '#c3d3cd'],
    ['lineWidth', 1],
  ];
  expect(drawGrid()).toEqual([...start, ...SQUARES]);
  // Every fifth line again, on top.
  const strong = [
    ['beginPath'],
    ['moveTo', 5.5, 0],
    ['lineTo', 5.5, 30],
    ['moveTo', 0, 5.5],
    ['lineTo', 50, 5.5],
    ['stroke'],
  ];
  expect(drawGrid({ gridMajor: true })).toEqual([
    ...start,
    ['globalAlpha', 0.35],
    ...SQUARES,
    ['globalAlpha', 0.75],
    ...strong,
    ['globalAlpha', 1],
  ]);
});

const row = (y: number, from: number, to: number) => [
  ['moveTo', from, y],
  ['lineTo', to, y],
];

test('the ruled grid has only the lines across', () => {
  expect(drawGrid({ gridStyle: 'ruled' })).toEqual([
    ['strokeStyle', '#c3d3cd'],
    ['lineWidth', 1],
    ['beginPath'],
    ...row(5.5, 0, 50),
    ...row(25.5, 0, 50),
    ['stroke'],
  ]);
});

/** Where the dots are. Each dash has no length, and its round ends are the dot. */
function dots(options: Parameters<typeof drawGrid>[0]) {
  const log = drawGrid({ gridStyle: 'dots', ...options });
  const valuesOf = (name: string) =>
    log.flatMap(([each, ...values]) => (each === name ? [values as number[]] : []));
  const [pattern = [], after] = valuesOf('setLineDash') as unknown as number[][][];
  const [[dash, step] = [0, 0]] = pattern as [number[]];
  expect(dash).toBe(0);
  // Whatever is drawn next has no dashes.
  expect(after).toEqual([[]]);
  expect(valuesOf('stroke')).toHaveLength(1);
  const [[left = 0] = []] = valuesOf('moveTo');
  const [[right = 0] = []] = valuesOf('lineTo');
  const columns = [];
  for (let x = left; x < right; x += step as number) columns.push(x);
  return { step, columns, rows: valuesOf('moveTo').map(([, y]) => y) };
}

test('the dots are where the lines would cross', () => {
  // Also the ones just outside, of which a part can show.
  expect(dots({})).toEqual({
    step: 20,
    columns: [-14.5, 5.5, 25.5, 45.5],
    rows: [-14.5, 5.5, 25.5],
  });
});

test('the dots get further apart when zooming out, as the lines do', () => {
  expect(dots({ zoom: 2 }).step).toBe(40);
  expect(dots({ zoom: 0.5 }).step).toBe(10);
  expect(dots({ zoom: 0.4 }).step).toBe(40);
  expect(dots({ zoom: 0.02, size: { width: 200, height: 100 } }).step).toBe(10);
});

test('a large screen full of dots is one line for each row', () => {
  const log = drawGrid({ gridStyle: 'dots', size: { width: 2560, height: 1440 } });
  expect(log.filter(([name]) => name === 'lineTo').length).toBeLessThan(80);
});

describe('an arrow with right angles', () => {
  const boxes = [
    { ...rectangle, id: 'from', y: 100 },
    { ...rectangle, id: 'to', x: 300, y: 300 },
  ];
  const measure = (line: string) => line.length * 10;

  /** Everything that is traced, as in the `d` of a path, without what only clips. */
  class Traced {
    data = '';
    #add(letter: string, numbers: number[]) {
      this.data += letter + numbers.map((each) => Number(each.toFixed(3))).join(' ');
    }
    moveTo = (...to: number[]) => this.#add('M', to);
    lineTo = (...to: number[]) => this.#add('L', to);
    quadraticCurveTo = (...to: number[]) => this.#add('Q', to);
    bezierCurveTo = (...to: number[]) => this.#add('C', to);
    ellipse() {}
    rect() {}
    closePath() {}
  }
  /** A dot is an ellipse on a canvas and four arcs in a file, and both start at the same point. */
  const linesOf = (data: string) =>
    data
      .replace(/A[^MLQCZ]*|Z/g, '')
      .match(/[MLQC][^MLQC]*/g)
      ?.filter((each, index, all) => each !== all[index - 1]) ?? [];

  function trace(scene: Scene, look: Look, overlay?: 'highlighted' | 'selected') {
    const traced = new Traced();
    const context = Object.assign(stubCanvas({ width: 800, height: 600 }), { drawImage: vi.fn() });
    for (const name of ['moveTo', 'lineTo', 'quadraticCurveTo', 'bezierCurveTo'] as const)
      context[name].mockImplementation((...numbers: number[]) => traced[name](...numbers));
    vi.stubGlobal('Path2D', Traced);
    context.stroke.mockImplementation((path?: Traced) => {
      if (path) traced.data += path.data;
    });
    context.fill.mockImplementation((path?: unknown) => {
      if (path instanceof Traced) traced.data += path.data;
    });
    const surface = {
      context: context as never,
      size: { width: 800, height: 600 },
      pixelRatio: 1,
    };
    const camera = { x: -100, y: -100, zoom: 1 };
    const element = scene.get('elbow') as CanvasElement;
    if (overlay)
      drawOverlay(
        surface,
        {
          highlighted: overlay === 'highlighted' ? element : null,
          selected: overlay === 'selected' ? [element] : [],
          frame: null,
          handles: [],
          point: null,
          marquee: null,
          guides: [],
        },
        camera,
        { accent: '#000000', guide: '#000000', handleFill: '#000000', look, measure },
      );
    else
      drawScene(surface, scene, camera, {
        fontFamily: 'sans-serif',
        textColor: '#000000',
        gridColor: '#000000',
        gridMajor: false,
        look,
        measure,
      });
    return linesOf(traced.data);
  }

  function traceSvg(scene: Scene, look: Look) {
    const elements = [scene.get('elbow') as CanvasElement];
    const svg = toSvg(
      elements,
      { minX: 0, minY: 0, maxX: 500, maxY: 500 },
      {
        fontFamily: 'Inter',
        textColor: '#000000',
        background: '#ffffff',
        look,
        fontCss: '',
        measure,
        baseline: (fontSize) => fontSize,
        codeBaseline: (fontSize) => fontSize,
      },
    );
    const { documentElement: root } = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const paths = [...root.querySelectorAll('g path')].filter((path) => !path.closest('clipPath'));
    return linesOf(paths.map((path) => path.getAttribute('d')).join(''));
  }

  const LOOKS: [string, Look][] = [
    ['square corners', { sketch: false, radius: 0, codeRadius: 0 }],
    ['round corners', { sketch: false, radius: 32, codeRadius: 16 }],
    ['square corners by hand', { sketch: true, radius: 0, codeRadius: 0 }],
    ['round corners by hand', { sketch: true, radius: 32, codeRadius: 16 }],
  ];
  const KINDS: [string, Partial<ArrowElement>][] = [
    ['clean', {}],
    ['dashed', { dash: 'dashed' }],
    ['dotted and thick', { dash: 'dotted', strokeWidth: 8 }],
    ['see-through', { opacity: 0.5 }],
    ['triangles', { startHead: 'triangle', endHead: 'triangle' }],
    ['dots', { startHead: 'dot', endHead: 'dot' }],
    ['bars', { startHead: 'bar', endHead: 'bar' }],
    ['a line', { endHead: 'none' }],
    ['text', { text: 'yes' }],
    ['text, dashed and see-through', { text: 'yes', dash: 'dashed', opacity: 0.5 }],
  ];

  test.each(
    LOOKS.flatMap(([look, value]) =>
      KINDS.map(([kind, more]) => [look, kind, value, more] as const),
    ),
  )('is the same on the canvas and in an SVG: %s, %s', (_, __, look, more) => {
    // The whole board on the screen, and only the arrow in the file.
    const scene = new Scene([...boxes, { ...elbow, ...more }], measure);
    const alone = new Scene([scene.get('elbow') as CanvasElement], measure, true);
    const lines = trace(alone, look);
    expect(lines.length).toBeGreaterThan(2);
    expect(traceSvg(scene, look)).toEqual(lines);
    // Only round corners have curves in clean lines.
    if (!look.sketch) expect(lines.some((each) => each[0] === 'Q')).toBe(look.radius > 0);
  });

  test.each(LOOKS.slice(0, 2))('is highlighted with the same %s, also with text', (_, look) => {
    for (const text of ['', 'yes']) {
      const scene = new Scene([...boxes, { ...elbow, text }], measure);
      const alone = new Scene([scene.get('elbow') as CanvasElement], measure, true);
      expect(trace(alone, look, 'highlighted')).toEqual(trace(alone, look));
    }
  });

  test.each(LOOKS.slice(0, 2))('is selected with the same %s, also with text', (_, look) => {
    for (const text of ['', 'yes']) {
      // Its handles show where the ends are, so the selection has no heads.
      const scene = new Scene([...boxes, { ...elbow, text, endHead: 'none' }], measure);
      expect(trace(scene, look, 'selected')).toEqual(
        trace(new Scene([scene.get('elbow') as CanvasElement], measure, true), look),
      );
    }
  });

  test.each(LOOKS)('one without a route does not depend on this: %s', (_, look) => {
    for (const more of [{}, { bend: 0.3 }, { points: [{ x: 50, y: 0 }] }] as const)
      for (const text of ['', 'yes']) {
        const plain = { ...elbow, ...more, text, route: undefined } as unknown as ArrowElement;
        const { route: _route, ...before } = plain;
        const lines = [before as ArrowElement, { ...before, route: null } as ArrowElement].map(
          (each) => trace(new Scene([each]), look),
        );
        expect(lines[1]).toEqual(lines[0]);
        const square = { ...look, radius: 0 };
        expect(trace(new Scene([before as ArrowElement]), square)).toEqual(lines[0]);
      }
  });
});

test('a frame is painted in its own ink, without a fill, and see-through at once', () => {
  const { copies, alphas } = draw([{ ...frame, opacity: 0.5 }]);
  expect(copies).toEqual([]);
  expect(alphas).toEqual([0.5, 1]);
});
