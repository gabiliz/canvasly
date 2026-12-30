/** Elements as the tools make them, with the style that each tool has now. */
import type { ArrowElement, CodeElement, TextElement } from '@canvasly/shared';
import { CODE_SIZE } from './code.ts';
import type { Point } from './geometry.ts';
import type { ArrowTool } from './machine.ts';
import type { ToolStyles } from './styles.ts';
import { LINE_HEIGHT, type MeasureText, withText } from './text.ts';

interface Identity {
  readonly id: string;
  readonly z: number;
}

/** Empty, with the size that an empty one has. */
export function newText(
  tool: 'text' | 'code',
  identity: Identity,
  { x, y }: Point,
  styles: ToolStyles,
  measure: MeasureText,
): TextElement | CodeElement {
  const base = { ...identity, x, y, width: 0, height: 0, rotation: 0, text: '' };
  if (tool === 'code')
    return withText(
      { ...base, type: 'code', fontSize: CODE_SIZE, ...styles.code } satisfies CodeElement,
      '',
      measure,
    );
  // The first line is centered on the pointer.
  const top = y - (styles.text.fontSize * LINE_HEIGHT) / 2;
  return withText(
    { ...base, type: 'text', ...styles.text, y: top } satisfies TextElement,
    '',
    measure,
  );
}

export function newArrow(
  tool: ArrowTool,
  identity: Identity,
  ends: Pick<ArrowElement, 'start' | 'end' | 'startBinding' | 'endBinding'>,
  styles: ToolStyles,
): ArrowElement {
  return { ...identity, type: 'arrow', ...ends, ...styles[tool] };
}
