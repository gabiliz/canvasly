import type { BoardState, CanvasEngine } from './engine.ts';
import { exportBoard } from './export.ts';
import type { Tool } from './machine.ts';

interface Shortcut {
  /** As in `KeyboardEvent.key`, in lower case. */
  readonly key: string;
  /** ⌘ on a Mac, Ctrl elsewhere. */
  readonly mod?: boolean;
  readonly shift?: boolean;
}

/** One list for the keyboard, the toolbar and the command palette, so they cannot disagree. */
export interface BoardCommand {
  readonly id: string;
  readonly label: string;
  /** The first one is shown, if any. The others are common alternatives. */
  readonly shortcuts: readonly Shortcut[];
  readonly run: (engine: CanvasEngine) => void;
  readonly isEnabled?: (state: BoardState) => boolean;
  /** Changes the board, so viewers do not see it. The engine is what stops them. */
  readonly edits?: boolean;
}

export function isEnabled({ edits, isEnabled }: BoardCommand, state: BoardState): boolean {
  return !(edits && state.readOnly) && (isEnabled?.(state) ?? true);
}

const ZOOM_STEP = 1.25;
const hasElements = ({ elementCount }: BoardState) => elementCount > 0;
const hasSelection = ({ selection }: BoardState) => selection.size > 0;

const tool = (value: Tool, label: string, key: string): BoardCommand & { tool: Tool } => ({
  id: `tool-${value}`,
  label,
  shortcuts: [{ key }],
  run: (engine) => engine.setTool(value),
  edits: value !== 'select',
  tool: value,
});

export const TOOL_COMMANDS = [
  tool('select', 'Select', 'v'),
  tool('rectangle', 'Rectangle', 'r'),
  tool('ellipse', 'Ellipse', 'o'),
  tool('arrow', 'Arrow', 'a'),
  tool('freehand', 'Draw', 'p'),
  tool('text', 'Text', 't'),
  tool('sticky', 'Sticky note', 's'),
];

export const UNDO: BoardCommand = {
  id: 'undo',
  label: 'Undo',
  shortcuts: [{ key: 'z', mod: true }],
  run: (engine) => engine.undo(),
  edits: true,
  isEnabled: ({ canUndo }) => canUndo,
};

export const REDO: BoardCommand = {
  id: 'redo',
  label: 'Redo',
  shortcuts: [
    { key: 'z', mod: true, shift: true },
    { key: 'y', mod: true },
  ],
  run: (engine) => engine.redo(),
  edits: true,
  isEnabled: ({ canRedo }) => canRedo,
};

export const ZOOM_IN: BoardCommand = {
  id: 'zoom-in',
  label: 'Zoom in',
  shortcuts: [{ key: '+' }, { key: '=' }],
  run: (engine) => engine.zoomBy(ZOOM_STEP),
};

export const ZOOM_OUT: BoardCommand = {
  id: 'zoom-out',
  label: 'Zoom out',
  shortcuts: [{ key: '-' }],
  run: (engine) => engine.zoomBy(1 / ZOOM_STEP),
};

export const ZOOM_RESET: BoardCommand = {
  id: 'zoom-reset',
  label: 'Zoom to 100%',
  shortcuts: [{ key: '0' }],
  run: (engine) => engine.resetZoom(),
};

export const ZOOM_FIT: BoardCommand = {
  id: 'zoom-fit',
  label: 'Zoom to fit',
  shortcuts: [{ key: '1' }],
  run: (engine) => engine.zoomToFit(),
};

export const TOGGLE_GRID: BoardCommand = {
  id: 'toggle-grid',
  label: 'Grid',
  shortcuts: [{ key: 'g' }],
  run: (engine) => engine.toggleGrid(),
};

export const COMMANDS: readonly BoardCommand[] = [
  ...TOOL_COMMANDS,
  UNDO,
  REDO,
  {
    id: 'select-all',
    label: 'Select all',
    shortcuts: [{ key: 'a', mod: true }],
    run: (engine) => engine.selectAll(),
  },
  {
    id: 'duplicate',
    label: 'Duplicate',
    shortcuts: [{ key: 'd', mod: true }],
    run: (engine) => engine.duplicateSelection(),
    edits: true,
    isEnabled: hasSelection,
  },
  {
    id: 'delete',
    label: 'Delete',
    shortcuts: [{ key: 'delete' }, { key: 'backspace' }],
    run: (engine) => engine.deleteSelection(),
    edits: true,
    isEnabled: hasSelection,
  },
  {
    id: 'edit-text',
    label: 'Edit text',
    shortcuts: [{ key: 'enter' }],
    run: (engine) => engine.editSelection(),
    edits: true,
    isEnabled: ({ selection }) => selection.size === 1,
  },
  ZOOM_IN,
  ZOOM_OUT,
  ZOOM_RESET,
  ZOOM_FIT,
  TOGGLE_GRID,
  {
    id: 'export-png',
    label: 'Export as PNG',
    shortcuts: [],
    run: (engine) => void exportBoard(engine, 'png'),
    isEnabled: hasElements,
  },
  {
    id: 'export-svg',
    label: 'Export as SVG',
    shortcuts: [],
    run: (engine) => void exportBoard(engine, 'svg'),
    isEnabled: hasElements,
  },
];

const PALETTE_SHORTCUT: Shortcut = { key: 'k', mod: true };

/** Runs the command for a key press. Returns whether there was one. */
export function runShortcut(
  event: KeyboardEvent,
  engine: CanvasEngine,
  openPalette: () => void,
): boolean {
  if (matches(event, PALETTE_SHORTCUT)) {
    openPalette();
    return true;
  }
  if (event.key === 'Escape') {
    engine.cancel();
    return true;
  }
  // Enter presses the focused button or follows the focused link.
  if (event.key === 'Enter' && event.target instanceof Element && event.target.closest('button, a'))
    return false;
  const command = COMMANDS.find(({ shortcuts }) =>
    shortcuts.some((shortcut) => matches(event, shortcut)),
  );
  if (!command) return false;
  if (isEnabled(command, engine.store.getState())) command.run(engine);
  return true;
}

function matches(event: KeyboardEvent, { key, mod = false, shift = false }: Shortcut): boolean {
  if (event.altKey || event.key.toLowerCase() !== key) return false;
  if ((event.metaKey || event.ctrlKey) !== mod) return false;
  // Some keyboards need shift to type a symbol such as +.
  return event.shiftKey === shift || !/^[a-z]/.test(key);
}

const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);

export function shortcutLabel({ shortcuts: [shortcut] }: BoardCommand): string {
  return shortcut ? formatShortcut(shortcut) : '';
}

export function formatShortcut({ key, mod, shift }: Shortcut): string {
  const name =
    key.length === 1 ? key.toUpperCase() : `${key.charAt(0).toUpperCase()}${key.slice(1)}`;
  return isMac
    ? `${shift ? '⇧' : ''}${mod ? '⌘' : ''}${name}`
    : `${mod ? 'Ctrl+' : ''}${shift ? 'Shift+' : ''}${name}`;
}

export const PALETTE_LABEL = formatShortcut(PALETTE_SHORTCUT);
