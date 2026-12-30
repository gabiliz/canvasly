import type { CanvasElement, FreehandElement } from '@canvasly/shared';
import { expect, test } from 'vitest';
import { arrow, ellipse, rectangle, sticky, text } from '../test-elements.ts';
import { type SvgStyle, toSvg } from './export-svg.ts';

const freehand: FreehandElement = {
  ...rectangle,
  id: 'freehand',
  type: 'freehand',
  points: [
    { x: 0, y: 0 },
    { x: 0.5, y: 1 },
    { x: 1, y: 0 },
  ],
};

/** The parser of the browser refuses what is not valid XML, unlike the one for HTML. */
const render = (...elements: CanvasElement[]) => renderWith({}, ...elements);

function renderWith(more: Partial<SvgStyle>, ...elements: CanvasElement[]) {
  const svg = toSvg(
    elements,
    { minX: -20, minY: -20, maxX: 120, maxY: 80 },
    {
      fontFamily: 'Inter, "Segoe UI"',
      textColor: '#181b21',
      background: '#ffffff',
      look: { sketch: false, radius: 0, codeRadius: 0 },
      fontCss: '',
      // Every character is 10 wide.
      measure: (value) => value.length * 10,
      baseline: (fontSize) => fontSize,
      codeBaseline: (fontSize) => fontSize,
      ...more,
    },
  );
  const { documentElement: root } = new DOMParser().parseFromString(svg, 'image/svg+xml');
  expect(root.querySelector('parsererror')).toBeNull();
  expect(root.tagName).toBe('svg');
  const lines = [...root.querySelectorAll('text')];
  return { root, lines, paths: [...root.querySelectorAll('path')] };
}

test('has every type of element, in the order given, on a background', () => {
  const { root } = render(rectangle, ellipse, arrow, freehand, sticky, text);
  expect(root.getAttribute('viewBox')).toBe('-20 -20 140 100');
  expect(root.firstElementChild?.getAttribute('fill')).toBe('#ffffff');
  const drawn = [...(root.querySelector('g')?.children ?? [])].map(({ tagName }) => tagName);
  expect(drawn).toEqual(['path', 'path', 'path', 'path', 'rect', 'clipPath', 'g', 'text']);
});

test('traces shapes as closed paths and leaves arrows open', () => {
  const { paths } = render(rectangle, arrow);
  expect(paths[0]?.getAttribute('d')).toBe('M0 0L100 0L100 50L0 50Z');
  expect(paths[1]?.getAttribute('d')).toMatch(/^M0 0L100 100M.*L100 100L/);
  expect(paths[1]?.getAttribute('fill')).toBe('none');
});

test('rotates around the center, in degrees', () => {
  const { root } = render({ ...sticky, rotation: Math.PI / 2 });
  const rotated = root.querySelector('[transform]');
  expect(rotated?.getAttribute('transform')).toBe('rotate(90 50 25)');
  // The clip turns with the note, or it would cut its text.
  expect(rotated?.querySelector('clipPath')).not.toBeNull();
});

test('wraps the text of a note and clips each note to its own box', () => {
  const { root, lines } = render(
    { ...sticky, width: 112, text: 'one two three' },
    { ...sticky, id: 'other', text: 'four' },
  );
  expect(lines.map((line) => [line.textContent, line.getAttribute('y')])).toEqual([
    ['one two', '36'],
    ['three', '61'],
    ['four', '36'],
  ]);
  const clips = lines.map((line) => line.parentElement?.getAttribute('clip-path'));
  expect(clips).toEqual(['url(#clip-0)', 'url(#clip-0)', 'url(#clip-1)']);
  expect(root.querySelector('#clip-0 rect')?.getAttribute('width')).toBe('112');
});

test('keeps empty lines and the spaces of a text', () => {
  const { lines } = render({ ...text, text: 'a\n\n  b\tc' });
  expect(lines.map((line) => [line.textContent, line.getAttribute('y')])).toEqual([
    ['a', '20'],
    ['  b c', '70'],
  ]);
  expect(lines[1]?.getAttribute('xml:space')).toBe('preserve');
});

test('text and colors from other people cannot add anything to the file', () => {
  const attack = '"/><script>alert(1)</script>&amp;';
  const { root, lines, paths } = render(
    { ...rectangle, fill: attack, stroke: attack },
    { ...freehand, stroke: attack },
    { ...sticky, width: 1_000, fill: attack, text: attack },
    { ...text, text: attack },
  );
  expect(root.querySelector('script')).toBeNull();
  expect(lines.map((line) => line.textContent)).toEqual([attack, attack]);
  expect(paths[0]?.getAttribute('fill')).toBe(attack);
});

test('drops the characters that XML forbids and keeps the rest', () => {
  const { lines } = render({ ...text, text: 'a\u0000b\u000Bc\u001Bd\uFFFEe \uD83D é 🎨' });
  expect(lines[0]?.textContent).toBe('abcde \uFFFD é 🎨');
});

test('draws dashes, widths and see-through strokes', () => {
  const { paths } = render(
    { ...rectangle, fill: 'none', strokeWidth: 4, dash: 'dashed' },
    { ...arrow, dash: 'dotted' },
    { ...freehand, brush: 'highlighter' },
  );
  const [shape, line, head, highlight] = paths;
  expect(shape?.getAttribute('fill')).toBe('none');
  expect(shape?.getAttribute('stroke-width')).toBe('4');
  expect(shape?.getAttribute('stroke-dasharray')).toBe('12 12');
  expect(line?.getAttribute('stroke-dasharray')).toBe('0 5');
  // Only the line of an arrow has dashes.
  expect(head?.getAttribute('stroke-dasharray')).toBeNull();
  expect(highlight?.getAttribute('fill-opacity')).toBe('0.45');
});

test('text without a color can be read on the board, or on its note', () => {
  const { lines } = render(
    text,
    { ...text, color: '#dc2626' },
    { ...sticky, fill: '#1f2937' },
    { ...sticky, color: '#16a34a' },
  );
  const fills = lines.map((line) => line.getAttribute('fill'));
  expect(fills).toEqual(['#181b21', '#dc2626', '#ffffff', '#16a34a']);
});

test('draws by hand, with the fill apart from its lines, and brings the font', () => {
  const { root, paths } = renderWith(
    {
      look: { sketch: true, radius: 12, codeRadius: 12 },
      fontCss: '@font-face{font-family:"Patrick Hand"}',
    },
    rectangle,
    { ...ellipse, fill: 'none' },
    { ...arrow, bend: 0.25 },
    sticky,
  );
  expect(root.querySelector('style')?.textContent).toContain('Patrick Hand');
  const fills = paths.map((path) => path.getAttribute('fill'));
  expect(fills).toEqual(['#ffffff', 'none', 'none', 'none', '#ffffff']);
  expect(paths[0]?.getAttribute('stroke')).toBeNull();
  expect(paths[4]?.getAttribute('d')).toMatch(/^M12 0L88 0Q100 0 100 12/);
});

test('code has its theme, and what people wrote in it stays text', () => {
  const { root, lines } = render({
    ...rectangle,
    id: 'code',
    type: 'code',
    fontSize: 16,
    text: '<script>\n\n  "&"',
    language: 'xml',
    theme: 'light',
  });
  expect(root.querySelector('script')).toBeNull();
  expect(lines.map((line) => line.textContent)).toEqual(['<script>', '  "&"']);
  expect(lines[1]?.getAttribute('y')).toBe('80');
});

test('an arrow with points is one smooth curve through them', () => {
  const { paths } = render({
    ...arrow,
    end: { x: 200, y: 0 },
    points: [{ x: 100, y: -60 }],
  });
  expect(paths[0]?.getAttribute('d')).toMatch(
    /^M0 0C16.667 -10 66.667 -60 100 -60C133.333 -60 183.333 -10 200 0M/,
  );
});
