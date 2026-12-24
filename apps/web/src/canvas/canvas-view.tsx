import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { Announcements } from './announcements.tsx';
import styles from './canvas-view.module.css';
import { parseElements, serializeElements } from './clipboard.ts';
import { CommandPalette } from './command-palette.tsx';
import { nudgeOf, runShortcut } from './commands.ts';
import { AddHint, Toolbar, ViewControls } from './controls.tsx';
import type { BoardDocument } from './document.ts';
import { countElements } from './element-labels.ts';
import { ElementList } from './element-list.tsx';
import { CanvasEngine, type Rendering } from './engine.ts';
import { ExportNotice } from './export-notice.tsx';
import { useBoardLook } from './look-menu.tsx';
import { StylePanel } from './style-panel.tsx';
import { TextEditor } from './text-editor.tsx';

interface CanvasViewProps {
  document: BoardDocument;
  readOnly?: boolean;
  /** Messages that stay until something is done about them. They must not cover each other. */
  notices?: ReactNode;
  /** More interface on top of the board. */
  children?: (engine: CanvasEngine) => ReactNode;
}

export function CanvasView({ document, readOnly = false, notices, children }: CanvasViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const layers = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<CanvasEngine | null>(null);
  const [rendering, setRendering] = useState<Rendering>();

  useEffect(() => {
    if (!root.current || !layers.current) return;
    // Not in the JSX: React would keep the same canvases for the next engine, and a canvas can only
    // go to a worker once.
    const scene = createLayer(styles.layer);
    scene.setAttribute('role', 'img');
    scene.setAttribute('aria-label', 'Whiteboard');
    const overlay = createLayer(styles.layer, styles.overlay);
    layers.current.replaceChildren(scene, overlay);
    const created = new CanvasEngine(
      document,
      { root: root.current, scene, overlay },
      { readOnly, rendering, onRenderingError: () => setRendering('main') },
    );
    setEngine(created);
    return () => {
      created.destroy();
      setEngine(null);
    };
  }, [document, readOnly, rendering]);

  return (
    <div ref={root} className={styles.root}>
      <div ref={layers} />
      {engine && children?.(engine)}
      {engine && <Interface engine={engine} notices={notices} />}
    </div>
  );
}

function createLayer(...classNames: (string | undefined)[]): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.className = classNames.join(' ');
  return canvas;
}

function Interface({ engine, notices }: { engine: CanvasEngine; notices: ReactNode }) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  useBoardLook(engine);
  const count = useStore(engine.store, (state) => state.elementCount);

  useEffect(() => {
    if (paletteOpen) return;
    const controller = new AbortController();
    const { signal } = controller;
    window.addEventListener(
      'keydown',
      (event) => {
        if (isElsewhere(event.target)) return;
        // Only when nothing has the focus: on a control or a list, these keys can mean something.
        const isPlain = !event.altKey && !event.ctrlKey && !event.metaKey;
        const nudge = event.target === document.body && isPlain ? nudgeOf(event) : null;
        if (nudge) {
          if (engine.nudge(nudge)) event.preventDefault();
          return;
        }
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

  /** The button that was pressed can go away, and the next step is to move or name the element. */
  const add = () => {
    engine.addInMiddle();
    list.current?.focus({ preventScroll: true });
  };

  return (
    <>
      <TextEditor engine={engine} />
      <ElementList ref={list} engine={engine} />
      <Toolbar engine={engine} onOpenPalette={() => setPaletteOpen(true)} onAdd={add} />
      <AddHint engine={engine} onAdd={add} />
      <StylePanel engine={engine} />
      <ViewControls engine={engine} />
      <div className={styles.notices}>
        {notices}
        {/* The button goes away with the focus. */}
        <ExportNotice onDismiss={() => list.current?.focus({ preventScroll: true })} />
      </div>
      <p className="visually-hidden">{`${countElements(count)} on the board`}</p>
      <Announcements engine={engine} />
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
  return target instanceof Element && target.matches('input, textarea, select, [contenteditable]');
}
