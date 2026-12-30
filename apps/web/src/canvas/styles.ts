/** How new elements look, and how to change the look of the ones on the board. */
import type { CanvasElement } from '@canvasly/shared';
import {
  HIGHLIGHTER_WIDTH,
  hasPoints,
  isHighlighter,
  STROKE_WIDTH,
  strokeWidthOf,
} from './elements.ts';
import type { ShapeTool } from './machine.ts';
import { type MeasureText, TEXT_SIZE, withText } from './text.ts';

export type Dash = 'solid' | 'dashed' | 'dotted';

/** Everything that people can choose. Each kind of element has only some of it. */
export interface ElementStyle {
  readonly fill: string;
  readonly stroke: string;
  readonly strokeWidth: number;
  readonly dash: Dash;
  /** Of an arrow. See `arrowSchema`. */
  readonly bend: number;
  /** Of code. The names are in `code-themes.ts`. */
  readonly language: string;
  readonly theme: string;
  /** Of the text. */
  readonly color: string;
  readonly fontSize: number;
}
export type StyleKey = keyof ElementStyle;

/** What each tool draws with, which is what was last chosen for it. */
export type ToolStyles = {
  readonly rectangle: Pick<ElementStyle, 'fill' | 'stroke' | 'strokeWidth' | 'dash'>;
  readonly ellipse: Pick<ElementStyle, 'fill' | 'stroke' | 'strokeWidth' | 'dash'>;
  readonly arrow: Pick<ElementStyle, 'stroke' | 'strokeWidth' | 'dash' | 'bend'>;
  readonly freehand: Pick<ElementStyle, 'stroke' | 'strokeWidth'>;
  readonly highlighter: Pick<ElementStyle, 'stroke' | 'strokeWidth'>;
  readonly text: Pick<ElementStyle, 'color' | 'fontSize'>;
  readonly code: Pick<ElementStyle, 'language' | 'theme'>;
  readonly sticky: Pick<ElementStyle, 'fill' | 'color'>;
};

const LINE = { strokeWidth: STROKE_WIDTH, dash: 'solid' } as const;

export const DEFAULT_STYLES: ToolStyles = {
  rectangle: { fill: '#bfdbfe', stroke: '#2563eb', ...LINE },
  ellipse: { fill: '#bbf7d0', stroke: '#16a34a', ...LINE },
  arrow: { stroke: '#8b93a1', ...LINE, bend: 0 },
  freehand: { stroke: '#7c3aed', strokeWidth: 5 },
  highlighter: { stroke: '#facc15', strokeWidth: HIGHLIGHTER_WIDTH },
  text: { color: 'auto', fontSize: TEXT_SIZE },
  code: { language: 'typescript', theme: 'dark' },
  sticky: { fill: '#fde68a', color: 'auto' },
};

/** Thin, medium and thick. The same number would be thin for a pen and thick for a border. */
export const WIDTHS: Readonly<Record<ShapeTool, readonly [number, number, number]>> = {
  rectangle: [2, 4, 8],
  ellipse: [2, 4, 8],
  arrow: [2, 4, 8],
  freehand: [2.5, 5, 10],
  highlighter: [12, 20, 36],
  text: [2, 4, 8],
  code: [2, 4, 8],
  sticky: [2, 4, 8],
};

/** The tool that draws this element. */
export function toolOf(element: CanvasElement): ShapeTool {
  return isHighlighter(element) ? 'highlighter' : element.type;
}

export function styleKeys(tool: ShapeTool): readonly StyleKey[] {
  return Object.keys(DEFAULT_STYLES[tool]) as StyleKey[];
}

/** The style of an element, with what boards from before had no choice about. */
export function styleOf(element: CanvasElement): Partial<Record<StyleKey, unknown>> {
  switch (element.type) {
    case 'text':
      return { color: element.color ?? 'auto', fontSize: element.fontSize };
    case 'sticky':
      return { fill: element.fill, color: element.color ?? 'auto' };
    case 'code':
      return { language: element.language, theme: element.theme };
    case 'freehand':
      return { stroke: element.stroke, strokeWidth: strokeWidthOf(element) };
    case 'arrow':
      return {
        stroke: element.stroke,
        strokeWidth: strokeWidthOf(element),
        dash: element.dash ?? 'solid',
        // With points it is none of the simple curves.
        bend: hasPoints(element) ? undefined : (element.bend ?? 0),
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
 * text of another size needs another box.
 */
export function withStyle(
  element: CanvasElement,
  style: Partial<ElementStyle>,
  measure: MeasureText,
): CanvasElement {
  const simple = element.type === 'arrow' && hasPoints(element) && style.bend !== undefined;
  const next = { ...element, ...style, ...(simple && { points: [] }) } as CanvasElement;
  return next.type === 'text' && style.fontSize !== undefined
    ? withText(next, next.text, measure)
    : next;
}

/** Dash lengths for a line of this width. The ends are round, which makes each dash longer. */
export function dashPattern(dash: Dash | undefined, width: number): readonly number[] {
  if (dash === 'dashed') return [3 * width, 3 * width];
  // Nothing but the round ends.
  if (dash === 'dotted') return [0, 2.5 * width];
  return [];
}
