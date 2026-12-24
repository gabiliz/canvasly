import type { CSSProperties } from 'react';
import { useStore } from 'zustand';
import { worldToScreen } from './camera.ts';
import styles from './canvas-view.module.css';
import { boxCenter } from './elements.ts';
import type { CanvasEngine } from './engine.ts';
import { LINE_HEIGHT, STICKY_PADDING, TEXT_SIZE, textColorOf } from './text.ts';

/** A real text field on top of the element, so typing, IME, spelling and paste work natively. */
export function TextEditor({ engine }: { engine: CanvasEngine }) {
  const element = useStore(engine.store, (state) => state.editing);
  const camera = useStore(engine.store, (state) => state.camera);
  if (!element) return null;

  const { width, height, rotation } = element;
  const isSticky = element.type === 'sticky';
  const center = worldToScreen(camera, boxCenter(element));
  const style: CSSProperties = {
    // The text field is laid out in world units and scaled, so lines break as on the canvas.
    transform: `translate(${center.x}px, ${center.y}px) rotate(${rotation}rad) scale(${camera.zoom}) translate(-50%, -50%)`,
    // An empty text still needs room for the caret.
    width: isSticky ? width : width + 2,
    height,
    padding: isSticky ? STICKY_PADDING : 0,
    fontFamily: engine.fontFamily,
    fontSize: isSticky ? TEXT_SIZE : element.fontSize,
    lineHeight: LINE_HEIGHT,
    color: textColorOf(element, engine.colors.text),
    ...(isSticky && { whiteSpace: 'pre-wrap' }),
  };
  return (
    <textarea
      key={element.id}
      ref={focusAtEnd}
      className={styles.editor}
      style={style}
      aria-label={isSticky ? 'Note text' : 'Text'}
      maxLength={10_000}
      value={element.text}
      onChange={(event) => engine.updateText(event.target.value)}
      onBlur={() => engine.finishEditing()}
      onKeyDown={(event) => {
        // Escape also closes an IME's suggestions, which must not end the editing.
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        engine.finishEditing();
      }}
    />
  );
}

function focusAtEnd(field: HTMLTextAreaElement | null): void {
  field?.focus();
  field?.setSelectionRange(field.value.length, field.value.length);
}
