import type { ArrowElement, BoxElement, CanvasElement } from '@canvasly/shared';
import { aroundLine, arrowLabel, labelGap, traceAround } from './arrow-label.ts';
import { CODE_LINE_HEIGHT, codeFont, codePadding, linesOfCode } from './code.ts';
import { codeTheme } from './code-themes.ts';
import {
  boxCenter,
  FRAME_NAME_SIZE,
  hasFilledHead,
  hasOpenHead,
  isBox,
  isHighlighter,
  opacityOf,
  type ShapeElement,
  strokeWidthOf,
  textOf,
} from './elements.ts';
import type { Bounds, Point } from './geometry.ts';
import { HIGHLIGHTER_OPACITY } from './renderer.ts';
import {
  type Look,
  type PathSink,
  traceArrowLine,
  traceFilledHeads,
  traceFreehand,
  traceOpenHeads,
  tracePath,
  traceSketch,
  traceSketchedFilledHeads,
  traceSketchedOpenHeads,
} from './shapes.ts';
import { dashPattern } from './styles.ts';
import {
  frameLabel,
  LINE_HEIGHT,
  linesOfSticky,
  type MeasureText,
  STICKY_PADDING,
  shapeText,
  textColorOf,
  textSizeOf,
  visibleLines,
} from './text.ts';

export interface SvgStyle {
  readonly fontFamily: string;
  readonly textColor: string;
  readonly background: string;
  readonly look: Look;
  /** `@font-face` rules, so the text looks the same where the font is not installed. */
  readonly fontCss: string;
  readonly measure: MeasureText;
  /** From the top of a line to its baseline. */
  readonly baseline: (fontSize: number) => number;
  readonly codeBaseline: (fontSize: number) => number;
}

/** An SVG file with the elements, which come in paint order and with their arrows resolved. */
export function toSvg(elements: readonly CanvasElement[], bounds: Bounds, style: SvgStyle): string {
  const { minX, minY } = bounds;
  const width = bounds.maxX - minX;
  const height = bounds.maxY - minY;
  const area = { x: minX, y: minY, width, height };
  return [
    `<svg${attributes({
      xmlns: 'http://www.w3.org/2000/svg',
      width,
      height,
      viewBox: [minX, minY, width, height].map(round).join(' '),
    })}>`,
    ...(style.fontCss ? [`<style>${style.fontCss}</style>`] : []),
    `<rect${attributes({ ...area, fill: style.background })}/>`,
    `<g${attributes({
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'font-family': style.fontFamily,
    })}>`,
    ...elements.map((element, index) => grouped(element, shape(element, `clip-${index}`, style))),
    '</g>',
    '</svg>',
    '',
  ].join('\n');
}

/** What is about the whole element: its rotation, and its opacity, which a group blends once. */
function grouped(element: CanvasElement, content: string): string {
  const opacity = opacityOf(element);
  const isRotated = isBox(element) && element.rotation !== 0;
  if (!isRotated && opacity === 1) return content;
  const group = attributes({
    ...(isRotated && { transform: rotation(element) }),
    ...(opacity !== 1 && { opacity }),
  });
  return `<g${group}>${content}</g>`;
}

function rotation(element: BoxElement): string {
  const { x, y } = boxCenter(element);
  const degrees = (element.rotation * 180) / Math.PI;
  return `rotate(${round(degrees)} ${round(x)} ${round(y)})`;
}

function shape(element: CanvasElement, clipId: string, style: SvgStyle): string {
  const { look } = style;
  switch (element.type) {
    case 'rectangle':
    case 'ellipse': {
      const { fill } = element;
      const line = lineAttributes(element);
      const d = pathData(tracePath, element, look);
      const text = textInShape(element, clipId, style);
      if (!look.sketch) return `<path${attributes({ d, fill, ...line })}/>${text}`;
      const sketch = pathData(traceSketch, element, look);
      const inside = fill === 'none' ? '' : `<path${attributes({ d, fill })}/>`;
      return `${inside}<path${attributes({ d: sketch, fill: 'none', ...line })}/>${text}`;
    }
    case 'arrow': {
      const { dash = 'solid' } = element;
      const solid = { fill: 'none', ...lineAttributes({ ...element, dash: 'solid' }) };
      const trace = look.sketch
        ? { line: traceSketch, open: traceSketchedOpenHeads, filled: traceSketchedFilledHeads }
        : { line: traceArrowLine, open: traceOpenHeads, filled: traceFilledHeads };
      const d = pathData(trace.line, element, look);
      const gap = labelGap(element, style.measure);
      const text = gap ? textOnArrow(element, style) : '';
      const open = pathData(trace.open, element, look);
      const filled = hasFilledHead(element)
        ? `<path${attributes({ d: pathData(trace.filled, element, look), fill: element.stroke })}/>`
        : '';
      if (dash === 'solid' && !gap)
        return `<path${attributes({ d: d + open, ...solid })}/>${filled}`;
      // Only the line has dashes, and only the line stops at the text.
      const line = { ...solid, ...lineAttributes(element) };
      const clip = gap ? attributes({ 'clip-path': `url(#${clipId})` }) : '';
      return [
        gap ? clipAround(element, gap, clipId, style) : '',
        `<path${attributes({ d, ...line })}${clip}/>`,
        hasOpenHead(element) ? `<path${attributes({ d: open, ...solid })}/>` : '',
        filled,
        text,
      ].join('');
    }
    case 'freehand':
      return `<path${attributes({
        d: pathData(traceFreehand, element, look),
        fill: element.stroke,
        ...(isHighlighter(element) && { 'fill-opacity': HIGHLIGHTER_OPACITY }),
      })}/>`;
    case 'sticky': {
      const { x, y, width, height, fill } = element;
      const area = attributes({ x, y, width, height });
      const note =
        look.radius === 0
          ? `<rect${area}${attributes({ fill })}/>`
          : `<path${attributes({ d: pathData(tracePath, element, look), fill })}/>`;
      const lines = textLines(
        linesOfSticky(element, style.measure),
        { x: x + STICKY_PADDING, y: y + STICKY_PADDING },
        textSizeOf(element),
        textColorOf(element, style.textColor),
        style,
      );
      if (lines === '') return note;
      const clip = `<clipPath${attributes({ id: clipId })}><rect${area}/></clipPath>`;
      return `${note}${clip}<g${attributes({ 'clip-path': `url(#${clipId})` })}>${lines}</g>`;
    }
    case 'code': {
      const theme = codeTheme(element.theme);
      const { fontSize } = element;
      const padding = codePadding(element);
      const first = element.y + padding + style.codeBaseline(fontSize);
      const lines = linesOfCode(element).map((line, index) => {
        const y = first + index * fontSize * CODE_LINE_HEIGHT;
        const runs = line.map(
          ({ text, kind }) =>
            `<tspan${attributes({ fill: theme[kind] })}>${escapeXml(text)}</tspan>`,
        );
        const position = { x: element.x + padding, y, 'font-size': fontSize };
        return runs.length === 0
          ? ''
          : `<text${attributes({ ...position, 'xml:space': 'preserve' })}>${runs.join('')}</text>`;
      });
      const box = attributes({
        d: pathData(tracePath, element, look),
        fill: theme.background,
        stroke: theme.border,
        'stroke-width': 1,
      });
      const family = attributes({ 'font-family': codeFont().fontFamily });
      return `<path${box}/><g${family}>${lines.join('')}</g>`;
    }
    case 'text':
      return textLines(
        element.text.split('\n'),
        element,
        element.fontSize,
        textColorOf(element, style.textColor),
        style,
      );
    case 'frame': {
      const stroke = style.textColor;
      const line = { fill: 'none', stroke, 'stroke-width': strokeWidthOf(element) };
      const name = frameLabel(element, style.measure);
      const d = pathData(tracePath, element, look);
      return `<path${attributes({ d, ...line })}/>${textLines([name.line], name, FRAME_NAME_SIZE, stroke, style)}`;
    }
  }
}

function textInShape(element: ShapeElement, clipId: string, style: SvgStyle): string {
  if (textOf(element) === '') return '';
  const text = shapeText(element, style.measure);
  const color = textColorOf(element, style.textColor);
  const lines = textLines(visibleLines(element, text), text, text.fontSize, color, style, true);
  if (!text.isCut || lines === '') return lines;
  const outline = `<path${attributes({ d: pathData(tracePath, element, style.look) })}/>`;
  const clip = `<clipPath${attributes({ id: clipId })}>${outline}</clipPath>`;
  return `${clip}<g${attributes({ 'clip-path': `url(#${clipId})` })}>${lines}</g>`;
}

function textOnArrow(element: ArrowElement, style: SvgStyle): string {
  const label = arrowLabel(element, style.measure);
  return textLines(
    label.lines,
    label,
    label.fontSize,
    textColorOf(element, style.textColor),
    style,
    true,
  );
}

/** Everything around the line of an arrow, without the place of its text. */
function clipAround(element: ArrowElement, gap: Bounds, id: string, { measure }: SvgStyle): string {
  const path = new SvgPath();
  traceAround(path, aroundLine(element, measure), gap);
  const area = attributes({ d: path.data, 'clip-rule': 'evenodd' });
  return `<clipPath${attributes({ id })}><path${area}/></clipPath>`;
}

function lineAttributes(
  element: Extract<CanvasElement, { dash?: unknown }>,
): Record<string, string | number> {
  const width = strokeWidthOf(element);
  const dashes = dashPattern(element.dash, width);
  return {
    stroke: element.stroke,
    'stroke-width': width,
    ...(dashes.length > 0 && { 'stroke-dasharray': dashes.map(round).join(' ') }),
  };
}

/** One `<text>` for each line, because SVG does not break lines. `origin.x` can be their middle. */
function textLines(
  lines: readonly string[],
  origin: Point,
  fontSize: number,
  fill: string,
  { baseline }: SvgStyle,
  isCentered = false,
): string {
  const first = origin.y + baseline(fontSize);
  return lines
    .map((line, index) => {
      if (line.trim() === '') return '';
      const y = first + index * fontSize * LINE_HEIGHT;
      const position = { x: origin.x, y, 'font-size': fontSize, fill, 'xml:space': 'preserve' };
      // The program that opens the file measures the line, so it is centered in any font.
      const anchor = isCentered ? attributes({ 'text-anchor': 'middle' }) : '';
      return `<text${attributes(position)}${anchor}>${escapeXml(line)}</text>`;
    })
    .join('');
}

function pathData<T>(
  trace: (path: PathSink, element: T, look: Look) => void,
  element: T,
  look: Look,
): string {
  const path = new SvgPath();
  trace(path, element, look);
  return path.data;
}

/** Writes what the renderer traces on a canvas as the `d` of a `<path>`. */
class SvgPath implements PathSink {
  data = '';

  moveTo(x: number, y: number): void {
    this.data += `M${round(x)} ${round(y)}`;
  }

  lineTo(x: number, y: number): void {
    this.data += `L${round(x)} ${round(y)}`;
  }

  quadraticCurveTo(controlX: number, controlY: number, x: number, y: number): void {
    this.data += `Q${round(controlX)} ${round(controlY)} ${round(x)} ${round(y)}`;
  }

  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void {
    this.data += `C${[x1, y1, x2, y2, x, y].map(round).join(' ')}`;
  }

  closePath(): void {
    this.data += 'Z';
  }

  rect(x: number, y: number, width: number, height: number): void {
    this.moveTo(x, y);
    this.lineTo(x + width, y);
    this.lineTo(x + width, y + height);
    this.lineTo(x, y + height);
    this.closePath();
  }

  /** Always a whole one. In four arcs, so that a flat ellipse is still a line, as on a canvas. */
  ellipse(x: number, y: number, radiusX: number, radiusY: number): void {
    const arcTo = (toX: number, toY: number) => {
      this.data += `A${round(radiusX)} ${round(radiusY)} 0 0 1 ${round(toX)} ${round(toY)}`;
    };
    this.moveTo(x + radiusX, y);
    arcTo(x, y + radiusY);
    arcTo(x - radiusX, y);
    arcTo(x, y - radiusY);
    arcTo(x + radiusX, y);
    this.closePath();
  }
}

/** Everything goes through here, so nothing that people wrote can end an attribute or a tag. */
function attributes(values: Record<string, string | number>): string {
  return Object.entries(values)
    .map(([name, value]) => {
      const text = typeof value === 'number' ? round(value) : value;
      return ` ${name}="${escapeXml(String(text))}"`;
    })
    .join('');
}

/** Thousandths are too small to see, and the rest of the digits would double the file. */
function round(value: number): number {
  return Number(value.toFixed(3));
}

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
};

/**
 * Also drops the characters that XML forbids even when they are escaped: one of them, pasted into a
 * note, would make the whole file impossible to open.
 */
function escapeXml(value: string): string {
  return (
    value
      // A canvas draws all of these as a space.
      .replace(/[\t\n\f\r]/g, ' ')
      .replace(/[\p{Cc}\uFFFE\uFFFF]/gu, '')
      // Half of a surrogate pair. A canvas draws this same character for it.
      .replace(/\p{Cs}/gu, '\uFFFD')
      .replace(/[&<>"]/g, (character) => ENTITIES[character] ?? '')
  );
}
