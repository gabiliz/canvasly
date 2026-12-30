import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { Announcements } from './announcements.tsx';
import { BOARD_FILE_EXTENSION } from './board-file.ts';
import styles from './canvas-view.module.css';
import { parseElements, serializeElements } from './clipboard.ts';
import { CommandPalette } from './command-palette.tsx';
import { nudgeOf, runShortcut } from './commands.ts';
import { AddHint, Toolbar, ViewControls } from './controls.tsx';
import type { BoardDocument } from './document.ts';
import { countElements } from './element-labels.ts';
import { ElementList } from './element-list.tsx';
import { CanvasEngine, type Rendering } from './engine.ts';
import { fileRequests, openBoard } from './export.ts';
import { BoardNotice } from './export-notice.tsx';
import { showLaser } from './laser-trail.ts';
import { LookMenu, useBoardLook } from './look-menu.tsx';
import { Search } from './search.tsx';
import { StylePanel } from './style-panel.tsx';
import { TextEditor } from './text-editor.tsx';

interface CanvasViewProps {
  document: BoardDocument;
  readOnly?: boolean;
  /** Of this person, when the others see it too. */
  laserColor?: string;
  /** Messages that stay until something is done about them. They must not cover each other. */
  notices?: ReactNode;
  /** The button that shares the board, which only the page knows about. */
  share?: ReactNode;
  /**
   * More interface on top of the board. `corner` is the place for it in the top right corner, under
   * the buttons, once it is on the page.
   */
  children?: (engine: CanvasEngine, corner: HTMLElement | null) => ReactNode;
}

export function CanvasView({
  document,
  readOnly = false,
  laserColor,
  notices,
  share,
  children,
}: CanvasViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const layers = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<CanvasEngine | null>(null);
  const [rendering, setRendering] = useState<Rendering>();
  const [corner, setCorner] = useState<HTMLElement | null>(null);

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

  useEffect(() => {
    if (engine && layers.current) return showLaser(layers.current, engine, laserColor);
  }, [engine, laserColor]);

  return (
    <div ref={root} className={styles.root}>
      <div ref={layers} />
      {engine && children?.(engine, corner)}
      {engine && (
        <Interface engine={engine} notices={notices} share={share} cornerRef={setCorner} />
      )}
    </div>
  );
}

function createLayer(...classNames: (string | undefined)[]): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.className = classNames.join(' ');
  return canvas;
}

interface InterfaceProps {
  engine: CanvasEngine;
  notices: ReactNode;
  share: ReactNode;
  cornerRef: (element: HTMLElement | null) => void;
}

function Interface({ engine, notices, share, cornerRef }: InterfaceProps) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const beforePalette = useRef<Element | null>(null);
  const openPalette = useCallback(() => {
    beforePalette.current = document.activeElement;
    setPaletteOpen(true);
  }, []);
  useBoardLook(engine);
  const readOnly = useStore(engine.store, (state) => state.readOnly);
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
          // The board would follow an outlined match of the search, and not what moves.
          engine.focusElement(null);
          if (engine.nudge(nudge)) event.preventDefault();
          return;
        }
        if (runShortcut(event, engine, openPalette)) event.preventDefault();
      },
      { signal },
    );
    // The browser's own events, which need no permission to read the clipboard.
    const copy = (event: ClipboardEvent) => {
      const elements = engine.selectionWithContent;
      if (isElsewhere(event.target) || elements.length === 0) return;
      event.clipboardData?.setData('text/plain', serializeElements(elements));
      event.preventDefault();
      if (event.type === 'cut') engine.cutSelection();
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
  }, [engine, paletteOpen, openPalette]);

  const focusList = useCallback(() => list.current?.focus({ preventScroll: true }), []);

  /** The button that was pressed can go away, and the next step is to move or name the element. */
  const add = () => {
    engine.addInMiddle();
    focusList();
  };

  return (
    <>
      <TextEditor engine={engine} />
      <ElementList ref={list} engine={engine} />
      <Toolbar engine={engine} onOpenPalette={openPalette} onAdd={add} />
      <div className={styles.corner}>
        {(!readOnly || share) && (
          <div className={styles.actions}>
            {!readOnly && <LookMenu engine={engine} />}
            {share}
          </div>
        )}
        <div ref={cornerRef} className={styles.slot} />
      </div>
      <AddHint engine={engine} onAdd={add} />
      <Search engine={engine} beforePalette={beforePalette} />
      <FileInput engine={engine} />
      <div className={styles.styleArea}>
        <StylePanel engine={engine} onFocusLost={focusList} />
      </div>
      <ViewControls engine={engine} />
      <div className={styles.notices}>
        {notices}
        {/* The button goes away with the focus. */}
        <BoardNotice onDismiss={focusList} />
      </div>
      <p className="visually-hidden">{`${countElements(count)} on the board`}</p>
      <Announcements engine={engine} />
      <CommandPalette engine={engine} open={paletteOpen} onOpenChange={setPaletteOpen} />
    </>
  );
}

/** Asks for a file when the command does, and opens it. */
function FileInput({ engine }: { engine: CanvasEngine }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    // What is still being read is for this engine only.
    const board = new AbortController();
    const { signal } = board;
    input.addEventListener(
      'change',
      () => {
        const [file] = input.files ?? [];
        // Otherwise choosing the same file again would not be a change.
        input.value = '';
        if (file) void openBoard(engine, file, signal);
      },
      { signal },
    );
    // At once, because a browser only shows the files while it handles the click or the key.
    const unsubscribe = fileRequests.subscribe(() => input.click());
    return () => {
      board.abort();
      unsubscribe();
    };
  }, [engine]);
  return <input ref={ref} type="file" accept={`.${BOARD_FILE_EXTENSION}`} hidden />;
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
