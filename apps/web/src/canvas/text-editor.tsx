import type { ArrowElement } from '@canvasly/shared';
import { type CSSProperties, type KeyboardEvent, useCallback, useSyncExternalStore } from 'react';
import { useStore } from 'zustand';
import { arrowLabel, LABEL_WIDTH } from './arrow-label.ts';
import { worldToScreen } from './camera.ts';
import styles from './canvas-view.module.css';
import { CODE_LINE_HEIGHT, codeFont, codePadding } from './code.ts';
import { codeTheme } from './code-themes.ts';
import {
  boxCenter,
  FRAME_NAME_HEIGHT,
  FRAME_NAME_SIZE,
  type FrameElement,
  isLine,
  isShape,
  MAX_NAME_LENGTH,
  opacityOf,
  type ShapeElement,
  textOf,
  typedTextOf,
} from './elements.ts';
import type { CanvasEngine } from './engine.ts';
import type { Point } from './geometry.ts';
import {
  type BoardFont,
  frameLabel,
  LINE_HEIGHT,
  type MeasureText,
  STICKY_PADDING,
  shapeText,
  textColorOf,
  textSizeOf,
} from './text.ts';

/** A real text field on top of the element, so typing, IME, spelling and paste work natively. */
export function TextEditor({ engine }: { engine: CanvasEngine }) {
  const element = useStore(engine.store, (state) => state.editing);
  const camera = useStore(engine.store, (state) => state.camera);
  const font = useStore(engine.store, (state) => state.font);
  if (!element) return null;
  if (isShape(element)) {
    const place = placeInShape(element, font.measure);
    return (
      <CenteredEditor
        engine={engine}
        element={element}
        label="Shape text"
        font={font}
        place={place}
      />
    );
  }
  if (element.type === 'arrow')
    return <ArrowEditor engine={engine} element={element} font={font} />;
  if (element.type === 'frame')
    return <FrameNameEditor engine={engine} element={element} font={font} />;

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
    fontFamily: isCode ? codeFont().fontFamily : font.fontFamily,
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

/** Over the frame, where the canvas has the name. All of a long name shows while it is edited. */
function FrameNameEditor({
  engine,
  element,
  font,
}: {
  engine: CanvasEngine;
  element: FrameElement;
  font: BoardFont;
}) {
  const camera = useStore(engine.store, (state) => state.camera);
  const name = typedTextOf(element);
  const label = frameLabel(element, font.measure);
  const { x, y } = worldToScreen(camera, label);
  return (
    <textarea
      key={element.id}
      ref={focusAtEnd}
      className={styles.editor}
      style={{
        transform: `translate(${x}px, ${y}px) scale(${camera.zoom})`,
        padding: 0,
        // Room for the caret.
        width: Math.max(element.width, font.measure(name, FRAME_NAME_SIZE) + 2),
        height: FRAME_NAME_HEIGHT,
        fontFamily: font.fontFamily,
        fontSize: FRAME_NAME_SIZE,
        lineHeight: LINE_HEIGHT,
        ...textColors(engine.colors.text, opacityOf(element)),
      }}
      aria-label="Frame name"
      rows={1}
      maxLength={MAX_NAME_LENGTH}
      value={name}
      onChange={(event) => engine.updateText(event.target.value)}
      onBlur={() => engine.finishEditing()}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') engine.finishEditing();
        else if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          // A name has one line, so this is the end of it, just as Escape is.
          event.currentTarget.dispatchEvent(
            new globalThis.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
          );
        }
      }}
    />
  );
}

/** Where the text field goes, in world units. */
interface Place {
  /** What it turns around. */
  readonly center: Point;
  readonly rotation: number;
  /** From the center to the top of the first line. */
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** All of the text shows while it is edited, also when the shape is too small and cuts it. */
function placeInShape(shape: ShapeElement, measure: MeasureText): Place {
  const { y, lineWidth, height } = shapeText(shape, measure);
  const center = boxCenter(shape);
  return { center, rotation: shape.rotation, top: y - center.y, width: lineWidth, height };
}

/** An attached arrow follows its shapes, which someone else can move while the text is typed. */
function ArrowEditor({
  engine,
  element,
  font,
}: {
  engine: CanvasEngine;
  element: ArrowElement;
  font: BoardFont;
}) {
  const subscribe = useCallback(
    (onChange: () => void) => engine.onElementsChange(onChange),
    [engine],
  );
  // The one in the document does not know where its shapes are.
  const onScreen = useSyncExternalStore(subscribe, () => engine.elementOnScreen(element.id));
  const arrow = onScreen?.type === 'arrow' ? onScreen : element;
  const { x, y, height } = arrowLabel(arrow, font.measure);
  const center = { x, y: y + height / 2 };
  return (
    <CenteredEditor
      engine={engine}
      element={element}
      label={isLine(element) ? 'Line text' : 'Arrow text'}
      font={font}
      place={{ center, rotation: 0, top: -height / 2, width: LABEL_WIDTH, height }}
    />
  );
}

/**
 * A text field does not center its lines from top to bottom, so it is only as tall as they are, and
 * goes where the canvas starts them.
 */
function CenteredEditor({
  engine,
  element,
  label,
  font,
  place: { center, rotation, top, width, height },
}: {
  engine: CanvasEngine;
  element: ShapeElement | ArrowElement;
  /** For screen readers. */
  label: string;
  font: BoardFont;
  place: Place;
}) {
  const camera = useStore(engine.store, (state) => state.camera);
  const { x, y } = worldToScreen(camera, center);
  return (
    <textarea
      key={element.id}
      ref={focusAtEnd}
      className={`${styles.editor} ${styles.centered}`}
      style={{
        transform: `translate(${x}px, ${y}px) rotate(${rotation}rad) scale(${camera.zoom}) translate(-50%, ${top}px)`,
        width,
        height,
        fontFamily: font.fontFamily,
        fontSize: textSizeOf(element),
        lineHeight: LINE_HEIGHT,
        ...textColors(textColorOf(element, engine.colors.text), opacityOf(element)),
      }}
      aria-label={label}
      maxLength={10_000}
      value={textOf(element)}
      onChange={(event) => engine.updateText(event.target.value)}
      onBlur={() => engine.finishEditing()}
      onKeyDown={(event) => {
        if (!event.nativeEvent.isComposing && event.key === 'Escape') engine.finishEditing();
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
