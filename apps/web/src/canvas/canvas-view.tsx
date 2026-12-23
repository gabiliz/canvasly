import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import styles from './canvas-view.module.css';
import { parseElements, serializeElements } from './clipboard.ts';
import { CommandPalette } from './command-palette.tsx';
import { runShortcut } from './commands.ts';
import { Toolbar, ViewControls } from './controls.tsx';
import type { BoardDocument } from './document.ts';
import { CanvasEngine } from './engine.ts';
import { TextEditor } from './text-editor.tsx';

interface CanvasViewProps {
  document: BoardDocument;
  readOnly?: boolean;
  /** More interface on top of the board. */
  children?: (engine: CanvasEngine) => ReactNode;
}

export function CanvasView({ document, readOnly = false, children }: CanvasViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const [engine, setEngine] = useState<CanvasEngine | null>(null);

  useEffect(() => {
    if (!root.current || !scene.current || !overlay.current) return;
    const layers = { root: root.current, scene: scene.current, overlay: overlay.current };
    const created = new CanvasEngine(document, layers, { readOnly });
    setEngine(created);
    return () => {
      created.destroy();
      setEngine(null);
    };
  }, [document, readOnly]);

  return (
    <div ref={root} className={styles.root}>
      <canvas ref={scene} className={styles.layer} role="img" aria-label="Whiteboard" />
      <canvas ref={overlay} className={`${styles.layer} ${styles.overlay}`} />
      {engine && children?.(engine)}
      {engine && <Interface engine={engine} />}
    </div>
  );
}

function Interface({ engine }: { engine: CanvasEngine }) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const count = useStore(engine.store, (state) => state.elementCount);

  useEffect(() => {
    if (paletteOpen) return;
    const controller = new AbortController();
    const { signal } = controller;
    window.addEventListener(
      'keydown',
      (event) => {
        if (isElsewhere(event.target)) return;
        if (runShortcut(event, engine, () => setPaletteOpen(true))) event.preventDefault();
      },
      { signal },
    );
    // The browser's own events, which need no permission to read the clipboard.
    const copy = (event: ClipboardEvent) => {
      const elements = engine.selectedElements;
      if (isElsewhere(event.target) || elements.length === 0) return;
      event.clipboardData?.setData('text/plain', serializeElements(elements));
      event.preventDefault();
      if (event.type === 'cut') engine.deleteSelection();
    };
    window.addEventListener('copy', copy, { signal });
    window.addEventListener('cut', copy, { signal });
    window.addEventListener(
      'paste',
      (event) => {
        if (isElsewhere(event.target)) return;
        const elements = parseElements(event.clipboardData?.getData('text/plain') ?? '');
        if (!elements) return;
        event.preventDefault();
        engine.paste(elements);
      },
      { signal },
    );
    return () => controller.abort();
  }, [engine, paletteOpen]);

  return (
    <>
      <TextEditor engine={engine} />
      <Toolbar engine={engine} onOpenPalette={() => setPaletteOpen(true)} />
      <ViewControls engine={engine} />
      <p className="visually-hidden">{`${count} elements on the board`}</p>
      <CommandPalette engine={engine} open={paletteOpen} onOpenChange={setPaletteOpen} />
    </>
  );
}

/** The board listens to the whole window, but keys and copies in these places are not for it. */
function isElsewhere(target: EventTarget | null): boolean {
  return isTextField(target) || isInDialog(target);
}

/** Also popovers, which have the same role. */
export const isInDialog = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest('[role="dialog"]') !== null;

export function isTextField(target: EventTarget | null): boolean {
  return target instanceof Element && target.matches('input, textarea, [contenteditable]');
}
