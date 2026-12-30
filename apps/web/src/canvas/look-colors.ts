/**
 * The colors that come from the look of the board. One is the default while it is the same as the
 * color that the look gave, and then the next look changes both. Comparing colors, and not a yes or
 * no, also works with a tab from before the looks: it changes the color and knows of nothing else.
 */
import type { CanvasElement, LookName } from '@canvasly/shared';
import { isFrame } from './elements.ts';
import { LOOKS } from './looks.ts';
import type { ShapeTool } from './machine.ts';
import {
  DEFAULT_STYLES,
  type ElementStyle,
  type LookColors,
  type ToolStyles,
  toolOf,
  widthsOf,
} from './styles.ts';

type Colors = Partial<Pick<ElementStyle, 'fill' | 'stroke'>>;
type MarkedColors = Colors & LookColors;

const KEYS = [
  ['fill', 'lookFill'],
  ['stroke', 'lookStroke'],
] as const;

const isSameColor = (a: string, b: string) => a === b || a.toLowerCase() === b.toLowerCase();

/** What a look gives to a tool, or the colors from before there were looks. */
function colorsOf(tool: ShapeTool, look: LookName | undefined): Colors {
  switch (tool) {
    case 'rectangle':
    case 'diamond':
    case 'ellipse':
      return look
        ? { fill: LOOKS[look].fills[tool], stroke: LOOKS[look].ink }
        : { fill: DEFAULT_STYLES[tool].fill, stroke: DEFAULT_STYLES[tool].stroke };
    case 'sticky':
      return { fill: look ? LOOKS[look].fills.sticky : DEFAULT_STYLES.sticky.fill };
    case 'arrow':
    case 'line':
    case 'freehand':
      return { stroke: look ? LOOKS[look].ink : DEFAULT_STYLES[tool].stroke };
    // The color of text is `auto`, and a highlighter and code have colors of their own.
    default:
      return {};
  }
}

/**
 * Whether nobody chose this color. Without a mark, it has to be the one from before the looks. With a
 * mark it can be that one too: undoing the first look of a board brings back the color and takes the
 * mark away, and the look that someone else chose at the same time can leave its mark there.
 */
function isDefault(
  color: string | undefined,
  mark: string | null | undefined,
  old: string,
): boolean {
  if (color === undefined || mark === null) return false;
  return isSameColor(color, old) || (mark !== undefined && isSameColor(color, mark));
}

/** Only what another look changes, or `null` when that is nothing. */
function changesFor(tool: ShapeTool, own: MarkedColors, look: LookName): MarkedColors | null {
  const colors = colorsOf(tool, look);
  const old = colorsOf(tool, undefined);
  const changes: Record<string, string> = {};
  for (const [key, markKey] of KEYS) {
    const color = colors[key];
    if (color === undefined || !isDefault(own[key], own[markKey], old[key] ?? '')) continue;
    if (!isSameColor(own[key] ?? '', color)) changes[key] = color;
    if (!isSameColor(own[markKey] ?? '', color)) changes[markKey] = color;
  }
  return Object.keys(changes).length > 0 ? changes : null;
}

/** The properties of the colors that nobody chose. */
export function defaultColorKeys(element: CanvasElement): readonly string[] {
  if (isFrame(element)) return [];
  const own = element as MarkedColors;
  const old = colorsOf(toolOf(element), undefined);
  return KEYS.flatMap(([key, markKey]) =>
    isDefault(own[key], own[markKey], old[key] ?? '') ? [key, markKey] : [],
  );
}

/**
 * The element in the colors of the look, or the same object when there is nothing to change. A frame
 * has no colors of its own: it is drawn with the ink of the board.
 */
export function withLook(element: CanvasElement, look: LookName): CanvasElement {
  if (isFrame(element)) return element;
  const changes = changesFor(toolOf(element), element as MarkedColors, look);
  return changes ? ({ ...element, ...changes } as CanvasElement) : element;
}

/** Marks the colors in a style as chosen, also when they are the ones that the look gave. */
export function asChosen(
  tool: ShapeTool,
  style: Partial<ElementStyle>,
): Partial<ElementStyle> & LookColors {
  const colors = colorsOf(tool, undefined);
  return {
    ...style,
    ...(colors.fill !== undefined && style.fill !== undefined && { lookFill: null }),
    ...(colors.stroke !== undefined && style.stroke !== undefined && { lookStroke: null }),
  };
}

/** What the tools draw with after the board goes from one look to another, or to none by undoing. */
export function stylesWithLook(
  styles: ToolStyles,
  before: LookName | undefined,
  look: LookName | undefined,
): ToolStyles {
  const next = Object.entries(styles).map(([name, style]) => {
    const tool = name as ShapeTool;
    return [
      tool,
      { ...toolColors(tool, style as MarkedColors, look), ...toolWidth(tool, style, before, look) },
    ];
  });
  return Object.fromEntries(next) as ToolStyles;
}

function toolColors(
  tool: ShapeTool,
  style: MarkedColors,
  look: LookName | undefined,
): MarkedColors {
  if (look) return { ...style, ...changesFor(tool, style, look) };
  const old = colorsOf(tool, undefined);
  const next: Record<string, unknown> = { ...style };
  for (const [key, markKey] of KEYS) {
    const color = old[key];
    if (color === undefined || !isDefault(style[key], style[markKey], color)) continue;
    next[key] = color;
    delete next[markKey];
  }
  return next;
}

/** Thin stays thin, and thick stays thick. */
function toolWidth(
  tool: ShapeTool,
  { strokeWidth }: Partial<ElementStyle>,
  before: LookName | undefined,
  look: LookName | undefined,
): Partial<ElementStyle> {
  const level = widthsOf(tool, before).indexOf(strokeWidth ?? 0);
  const width = widthsOf(tool, look)[level];
  return width === undefined ? {} : { strokeWidth: width };
}
