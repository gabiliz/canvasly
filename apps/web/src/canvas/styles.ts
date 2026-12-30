/** How new elements look, and how to change the look of the ones on the board. */
import type { CanvasElement } from '@canvasly/shared';
import { CODE_SIZE } from './code.ts';
import {
  type Head,
  HIGHLIGHTER_WIDTH,
  hasPoints,
  headOf,
  isDiamond,
  isHighlighter,
  isLine,
  opacityOf,
  STROKE_WIDTH,
  strokeWidthOf,
} from './elements.ts';
import type { ShapeTool } from './machine.ts';
import { type MeasureText, TEXT_SIZE, textSizeOf, withText } from './text.ts';

export type Dash = 'solid' | 'dashed' | 'dotted';

/** Everything that people can choose. Each kind of element has only some of it. */
export interface ElementStyle {
  readonly fill: string;
  readonly stroke: string;
  readonly strokeWidth: number;
  readonly dash: Dash;
  /** Of an arrow. See `arrowSchema`. */
  readonly bend: number;
  readonly startHead: Head;
  readonly endHead: Head;
  /** Of code. The names are in `code-themes.ts`. */
  readonly language: string;
  readonly theme: string;
  /** Of the text. */
  readonly color: string;
  readonly fontSize: number;
  /** Of the whole element. */
  readonly opacity: number;
}
export type StyleKey = keyof ElementStyle;

/** Everything can be see-through. Missing is 1, as in an element. */
type Styled<K extends StyleKey> = Pick<ElementStyle, K> & Partial<Pick<ElementStyle, 'opacity'>>;
type ShapeStyle = Styled<'fill' | 'stroke' | 'strokeWidth' | 'dash'>;
type ArrowStyle = Styled<'stroke' | 'strokeWidth' | 'dash' | 'bend' | 'startHead' | 'endHead'>;

/** What each tool draws with, which is what was last chosen for it. See `toolStyle` for arrows. */
export type ToolStyles = {
  readonly rectangle: ShapeStyle;
  readonly diamond: ShapeStyle;
  readonly ellipse: ShapeStyle;
  readonly arrow: ArrowStyle;
  readonly line: ArrowStyle;
  readonly freehand: Styled<'stroke' | 'strokeWidth'>;
  readonly highlighter: Styled<'stroke' | 'strokeWidth'>;
  readonly text: Styled<'color' | 'fontSize'>;
  readonly code: Styled<'language' | 'theme' | 'fontSize'>;
  readonly sticky: Styled<'fill' | 'color' | 'fontSize'>;
};

const LINE = { strokeWidth: STROKE_WIDTH, dash: 'solid' } as const;
const ARROW = { stroke: '#8b93a1', ...LINE, bend: 0, startHead: 'none', opacity: 1 } as const;

/** The keys are also what each kind of element can have. */
export const DEFAULT_STYLES: ToolStyles = {
  rectangle: { fill: '#bfdbfe', stroke: '#2563eb', ...LINE, opacity: 1 },
  diamond: { fill: '#ddd6fe', stroke: '#7c3aed', ...LINE, opacity: 1 },
  ellipse: { fill: '#bbf7d0', stroke: '#16a34a', ...LINE, opacity: 1 },
  arrow: { ...ARROW, endHead: 'arrow' },
  line: { ...ARROW, endHead: 'none' },
  freehand: { stroke: '#7c3aed', strokeWidth: 5, opacity: 1 },
  highlighter: { stroke: '#facc15', strokeWidth: HIGHLIGHTER_WIDTH, opacity: 1 },
  text: { color: 'auto', fontSize: TEXT_SIZE, opacity: 1 },
  code: { language: 'typescript', theme: 'dark', fontSize: CODE_SIZE, opacity: 1 },
  sticky: { fill: '#fde68a', color: 'auto', fontSize: TEXT_SIZE, opacity: 1 },
};

/** Thin, medium and thick. The same number would be thin for a pen and thick for a border. */
export const WIDTHS: Readonly<Record<ShapeTool, readonly [number, number, number]>> = {
  rectangle: [2, 4, 8],
  diamond: [2, 4, 8],
  ellipse: [2, 4, 8],
  arrow: [2, 4, 8],
  line: [2, 4, 8],
  freehand: [2.5, 5, 10],
  highlighter: [12, 20, 36],
  text: [2, 4, 8],
  code: [2, 4, 8],
  sticky: [2, 4, 8],
};

/** The tool that draws this element. */
export function toolOf(element: CanvasElement): ShapeTool {
  if (isHighlighter(element)) return 'highlighter';
  if (isDiamond(element)) return 'diamond';
  return isLine(element) ? 'line' : element.type;
}

export function styleKeys(tool: ShapeTool): readonly StyleKey[] {
  return Object.keys(DEFAULT_STYLES[tool]) as StyleKey[];
}

/**
 * What a tool draws with now. The heads chosen for a selected element can turn an arrow into a line
 * or a line into an arrow, and each tool still has to draw what its name says.
 */
export function toolStyle<T extends ShapeTool>(tool: T, styles: ToolStyles): ToolStyles[T];
export function toolStyle(tool: ShapeTool, styles: ToolStyles): Partial<ElementStyle> {
  if (tool === 'line') return { ...styles.line, startHead: 'none', endHead: 'none' };
  const { startHead, endHead } = styles.arrow;
  if (tool === 'arrow' && startHead === 'none' && endHead === 'none')
    return { ...styles.arrow, endHead: DEFAULT_STYLES.arrow.endHead };
  return styles[tool];
}

/** The style of an element, with what boards from before had no choice about. */
export function styleOf(element: CanvasElement): Partial<Record<StyleKey, unknown>> {
  return { ...ownStyleOf(element), opacity: opacityOf(element) };
}

function ownStyleOf(element: CanvasElement): Partial<Record<StyleKey, unknown>> {
  switch (element.type) {
    case 'text':
      return { color: element.color ?? 'auto', fontSize: element.fontSize };
    case 'sticky':
      return {
        fill: element.fill,
        color: element.color ?? 'auto',
        fontSize: textSizeOf(element),
      };
    case 'code':
      return {
        language: element.language,
        theme: element.theme,
        fontSize: element.fontSize,
      };
    case 'freehand':
      return { stroke: element.stroke, strokeWidth: strokeWidthOf(element) };
    case 'arrow':
      return {
        stroke: element.stroke,
        strokeWidth: strokeWidthOf(element),
        dash: element.dash ?? 'solid',
        // With points it is none of the simple curves.
        bend: hasPoints(element) ? undefined : (element.bend ?? 0),
        startHead: headOf(element, 'start'),
        endHead: headOf(element, 'end'),
      };
    default:
      return {
        fill: element.fill,
        stroke: element.stroke,
        strokeWidth: strokeWidthOf(element),
        dash: element.dash ?? 'solid',
      };
  }
}

/** The part of a choice that this kind of element can have. */
export function styleFor(tool: ShapeTool, style: Partial<ElementStyle>): Partial<ElementStyle> {
  const keys = styleKeys(tool);
  return Object.fromEntries(
    Object.entries(style).filter(
      ([key, value]) =>
        keys.includes(key as StyleKey) &&
        // A note without a color would look like text.
        !(tool === 'sticky' && value === 'none'),
    ),
  );
}

/**
 * The element with a style that its kind can have. A simple curve takes the place of the points, and
 * text of another size needs another box, or in a note, other lines.
 */
export function withStyle(
  element: CanvasElement,
  style: Partial<ElementStyle>,
  measure: MeasureText,
): CanvasElement {
  const simple = element.type === 'arrow' && hasPoints(element) && style.bend !== undefined;
  const next = { ...element, ...style, ...(simple && { points: [] }) } as CanvasElement;
  const hasText = next.type === 'text' || next.type === 'sticky' || next.type === 'code';
  return hasText && style.fontSize !== undefined ? withText(next, next.text, measure) : next;
}

/** Dash lengths for a line of this width. The ends are round, which makes each dash longer. */
export function dashPattern(dash: Dash | undefined, width: number): readonly number[] {
  if (dash === 'dashed') return [3 * width, 3 * width];
  // Nothing but the round ends.
  if (dash === 'dotted') return [0, 2.5 * width];
  return [];
}
