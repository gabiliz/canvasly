import type { CSSProperties, KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { worldToScreen } from './camera.ts';
import styles from './canvas-view.module.css';
import { CODE_LINE_HEIGHT, codeFont, codePadding } from './code.ts';
import { codeTheme } from './code-themes.ts';
import { boxCenter, opacityOf } from './elements.ts';
import type { CanvasEngine } from './engine.ts';
import { LINE_HEIGHT, STICKY_PADDING, textColorOf, textSizeOf } from './text.ts';

/** A real text field on top of the element, so typing, IME, spelling and paste work natively. */
export function TextEditor({ engine }: { engine: CanvasEngine }) {
  const element = useStore(engine.store, (state) => state.editing);
  const camera = useStore(engine.store, (state) => state.camera);
  if (!element) return null;

  const { width, height, rotation } = element;
  const isSticky = element.type === 'sticky';
  const isCode = element.type === 'code';
  const center = worldToScreen(camera, boxCenter(element));
  const style: CSSProperties = {
    // The text field is laid out in world units and scaled, so lines break as on the canvas.
    transform: `translate(${center.x}px, ${center.y}px) rotate(${rotation}rad) scale(${camera.zoom}) translate(-50%, -50%)`,
    // An empty text still needs room for the caret.
    width: isSticky ? width : width + 2,
    height,
    padding: isSticky ? STICKY_PADDING : isCode ? codePadding(element) : 0,
    fontFamily: isCode ? codeFont().fontFamily : engine.fontFamily,
    fontSize: textSizeOf(element),
    lineHeight: isCode ? CODE_LINE_HEIGHT : LINE_HEIGHT,
    // The canvas draws the code under this, in color, while it is typed.
    ...(isCode
      ? { color: 'transparent', caretColor: codeTheme(element.theme).plain, tabSize: 2 }
      : textColors(textColorOf(element, engine.colors.text), opacityOf(element))),
    ...(isSticky && { whiteSpace: 'pre-wrap' }),
  };
  return (
    <textarea
      key={element.id}
      ref={focusAtEnd}
      className={styles.editor}
      style={style}
      aria-label={isSticky ? 'Note text' : isCode ? 'Code' : 'Text'}
      spellCheck={!isCode}
      autoCapitalize={isCode ? 'off' : undefined}
      maxLength={10_000}
      value={element.text}
      onChange={(event) => engine.updateText(event.target.value)}
      onBlur={() => engine.finishEditing()}
      onKeyDown={(event) => {
        // Escape also closes an IME's suggestions, which must not end the editing.
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') engine.finishEditing();
        else if (isCode) indent(event);
      }}
    />
  );
}

/** See-through as on the canvas, but with a caret that can always be seen. */
function textColors(color: string, opacity: number): CSSProperties {
  if (opacity === 1) return { color };
  return {
    color: `color-mix(in srgb, ${color} ${opacity * 100}%, transparent)`,
    caretColor: color,
  };
}

/** Tab adds two spaces, and Enter starts where the last line did. Escape leaves the field. */
function indent(event: KeyboardEvent<HTMLTextAreaElement>): void {
  const { shiftKey, key, currentTarget: field } = event;
  if (shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
  let text: string;
  if (key === 'Tab') text = '  ';
  else if (key === 'Enter') {
    const line = field.value.slice(0, field.selectionStart).split('\n').at(-1) ?? '';
    text = `\n${/^[ \t]*/.exec(line)?.[0] ?? ''}`;
  } else return;
  event.preventDefault();
  // Deprecated, but nothing else keeps the undo of the field.
  document.execCommand('insertText', false, text);
}

function focusAtEnd(field: HTMLTextAreaElement | null): void {
  field?.focus();
  field?.setSelectionRange(field.value.length, field.value.length);
}
