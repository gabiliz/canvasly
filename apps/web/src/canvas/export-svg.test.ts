import type { CanvasElement, FreehandElement } from '@canvasly/shared';
import { expect, test } from 'vitest';
import { arrow, ellipse, frame, rectangle, sticky, text } from '../test-elements.ts';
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

test('a board without any of the later options gives the same file as before them', () => {
  const board = [
    { ...rectangle, strokeWidth: 4, rotation: 0.5 },
    { ...ellipse, fill: 'none', dash: 'dashed' },
    arrow,
    { ...arrow, id: 'bent', bend: 0.25, dash: 'dotted' },
    { ...arrow, id: 'winding', points: [{ x: 90, y: 10 }] },
    { ...sticky, width: 112, text: 'one two three' },
    text,
  ] as const;
  const look = { sketch: false, radius: 0, codeRadius: 0 };
  const file = (more: Partial<SvgStyle['look']>) =>
    renderWith({ look: { ...look, ...more } }, ...board).root.outerHTML;
  expect(file({})).toMatchInlineSnapshot(`
    "<svg xmlns="http://www.w3.org/2000/svg" width="140" height="100" viewBox="-20 -20 140 100">
    <rect x="-20" y="-20" width="140" height="100" fill="#ffffff"/>
    <g stroke-linecap="round" stroke-linejoin="round" font-family="Inter, &quot;Segoe UI&quot;">
    <g transform="rotate(28.648 50 25)"><path d="M0 0L100 0L100 50L0 50Z" fill="#ffffff" stroke="#000000" stroke-width="4"/></g>
    <path d="M100 25A50 25 0 0 1 50 50A50 25 0 0 1 0 25A50 25 0 0 1 50 0A50 25 0 0 1 100 25Z" fill="none" stroke="#000000" stroke-width="2" stroke-dasharray="6 6"/>
    <path d="M0 0L100 100M95.376 86.786L100 100L86.786 95.376" fill="none" stroke="#000000" stroke-width="2"/>
    <path d="M0 0Q0 100 100 100" fill="none" stroke="#000000" stroke-width="2" stroke-dasharray="0 5"/><path d="M87.386 93.926L100 100L87.386 106.074" fill="none" stroke="#000000" stroke-width="2"/>
    <path d="M0 0C15 1.667 73.333 -6.667 90 10C106.667 26.667 98.333 85 100 100M104.644 86.793L100 100L92.57 88.134" fill="none" stroke="#000000" stroke-width="2"/>
    <rect x="0" y="0" width="112" height="50" fill="#ffffff"/><clipPath id="clip-5"><rect x="0" y="0" width="112" height="50"/></clipPath><g clip-path="url(#clip-5)"><text x="16" y="36" font-size="20" fill="#1f2937" xml:space="preserve">one two</text><text x="16" y="61" font-size="20" fill="#1f2937" xml:space="preserve">three</text></g>
    <text x="0" y="20" font-size="20" fill="#181b21" xml:space="preserve">Hello</text>
    </g>
    </svg>"
  `);
  expect(file({ sketch: true, radius: 12 })).toMatchInlineSnapshot(`
    "<svg xmlns="http://www.w3.org/2000/svg" width="140" height="100" viewBox="-20 -20 140 100">
    <rect x="-20" y="-20" width="140" height="100" fill="#ffffff"/>
    <g stroke-linecap="round" stroke-linejoin="round" font-family="Inter, &quot;Segoe UI&quot;">
    <g transform="rotate(28.648 50 25)"><path d="M12 0L88 0Q100 0 100 12L100 38Q100 50 88 50L12 50Q0 50 0 38L0 12Q0 0 12 0Z" fill="#ffffff"/><path d="M13.025 -1.222Q51.229 -1.285 86 0.323Q100 0 100.914 11.649Q102.23 20.834 100.585 39.059Q100 50 88.012 49.305Q53.949 54.188 14.153 50.947Q0 50 -1.824 40.009Q0.972 22.46 0.035 10.942Q0 0 11.769 1.502M12.305 -1.636Q52.939 -1.848 89.576 2.025Q100 0 98.127 13.525Q101.334 21.028 100.598 39.837Q100 50 86.322 50.666Q49.082 51.854 13.539 50.172Q0 50 -1.841 35.962Q3.429 23.004 1.087 13.899Q0 0 10.263 0.843" fill="none" stroke="#000000" stroke-width="4"/></g>
    <path d="M90.792 37.295Q82.872 45.333 65.594 46.97Q48.316 48.607 29.14 45.919Q9.965 43.232 4.767 36.522Q-0.43 29.812 1.262 18.439Q2.954 7.066 19.28 4.117Q35.606 1.168 52.533 0.703Q69.459 0.237 85.284 7.725Q101.109 15.212 102.132 24.515Q103.154 33.819 91.857 40.555" fill="none" stroke="#000000" stroke-width="2" stroke-dasharray="6 6"/>
    <path d="M0.037 1.649Q48.716 48.071 99.711 98.864M1.015 0.478Q50.037 46.194 101.933 100.15M95.888 87.322Q98.094 92.793 100.479 100.483M86.406 94.792Q91.537 99.385 100.83 99.099" fill="none" stroke="#000000" stroke-width="2"/>
    <path d="M-0.864 -1.252Q4.321 102.237 100.139 98.368" fill="none" stroke="#000000" stroke-width="2" stroke-dasharray="0 5"/><path d="M87.155 93.758Q92.615 96.063 99.453 100.717M88.306 106.024Q93.269 103.609 100.125 100.775" fill="none" stroke="#000000" stroke-width="2"/>
    <path d="M1.737 0.113C16.463 1.72 73.638 -6.535 90.089 9.757C106.541 26.049 98.721 83.18 100.448 97.864M0.776 2.171C15.898 3.451 74.685 -6.235 91.512 9.853C108.338 25.941 100.03 83.889 101.733 98.696M104.073 86.042Q103.07 95.141 99.516 99.516M93.446 87.705Q98.073 95.927 99.327 99.997" fill="none" stroke="#000000" stroke-width="2"/>
    <path d="M12 0L100 0Q112 0 112 12L112 38Q112 50 100 50L12 50Q0 50 0 38L0 12Q0 0 12 0Z" fill="#ffffff"/><clipPath id="clip-5"><rect x="0" y="0" width="112" height="50"/></clipPath><g clip-path="url(#clip-5)"><text x="16" y="36" font-size="20" fill="#1f2937" xml:space="preserve">one two</text><text x="16" y="61" font-size="20" fill="#1f2937" xml:space="preserve">three</text></g>
    <text x="0" y="20" font-size="20" fill="#181b21" xml:space="preserve">Hello</text>
    </g>
    </svg>"
  `);
});

test('draws diamonds, lines and heads', () => {
  const { paths } = render(
    { ...rectangle, shape: 'diamond' },
    { ...arrow, endHead: 'none' },
    { ...arrow, end: { x: 100, y: 0 }, startHead: 'bar', endHead: 'triangle', dash: 'dashed' },
  );
  const [diamond, line, dashed, bar, triangle] = paths;
  expect(paths).toHaveLength(5);
  expect(diamond?.getAttribute('d')).toBe('M50 0L100 25L50 50L0 25L50 0Z');
  expect(line?.getAttribute('d')).toBe('M0 0L100 100');
  expect(dashed?.getAttribute('stroke-dasharray')).toBe('6 6');
  expect(bar?.getAttribute('d')).toBe('M0 -7L0 7');
  expect(bar?.getAttribute('stroke-dasharray')).toBeNull();
  // Filled with the color of the line, and with no line around it.
  expect(triangle?.getAttribute('fill')).toBe('#000000');
  expect(triangle?.getAttribute('stroke')).toBeNull();
  expect(triangle?.getAttribute('d')).toMatch(/^M87\.386 -?6\.074L100 0L87\.386 -?6\.074Z$/);
});

test('an element is see-through as one group, together with its rotation', () => {
  const { root } = render(
    { ...rectangle, opacity: 0.5, rotation: Math.PI / 2 },
    { ...freehand, brush: 'highlighter', opacity: 0.5 },
    { ...rectangle, id: 'opaque', opacity: 1 },
  );
  const groups = [...root.querySelectorAll('g[opacity]')];
  expect(groups.map((group) => group.getAttribute('opacity'))).toEqual(['0.5', '0.5']);
  expect(groups[0]?.getAttribute('transform')).toBe('rotate(90 50 25)');
  // The two multiply.
  expect(groups[1]?.firstElementChild?.getAttribute('fill-opacity')).toBe('0.45');
  expect(root.querySelectorAll('g > path')).toHaveLength(3);
});

test('a note has text of its own size', () => {
  const { lines } = render({ ...sticky, fontSize: 36 }, { ...sticky, id: 'before' });
  expect(lines.map((line) => line.getAttribute('font-size'))).toEqual(['36', '20']);
});

test('a frame has a thin border and its name above it, straight in a look drawn by hand', () => {
  const look = { sketch: true, radius: 12, codeRadius: 0 };
  const { lines, paths } = renderWith({ look, textColor: '#123456' }, frame);
  expect(paths).toHaveLength(1);
  expect(paths[0]?.getAttribute('d')).toBe('M0 0L400 0L400 300L0 300Z');
  expect(paths[0]?.getAttribute('fill')).toBe('none');
  expect(paths[0]?.getAttribute('stroke')).toBe('#123456');
  expect(lines.map((line) => line.textContent)).toEqual(['Login']);
  expect(lines[0]?.getAttribute('fill')).toBe('#123456');
  expect(
    Number(lines[0]?.getAttribute('y') ?? lines[0]?.querySelector('tspan')?.getAttribute('y')),
  ).toBeLessThan(0);
});

test('a name wider than the frame ends in “…”', () => {
  const { lines } = render({ ...frame, width: 60, name: 'A long name' });
  expect(lines[0]?.textContent).toBe('A lon…');
  expect(render({ ...frame, width: 5 }).lines).toEqual([]);
});
