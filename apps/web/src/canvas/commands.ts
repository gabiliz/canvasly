import { type ArrangeAction, canArrange } from './arrange.ts';
import type { BoardState, CanvasEngine } from './engine.ts';
import { copyImage, exportBoard, requestFile, saveBoard } from './export.ts';
import { requestSearch } from './find-text.ts';
import type { Point } from './geometry.ts';
import { isBrush } from './machine.ts';
import { GRID_SIZE } from './snapping.ts';
import { TOOL_COMMANDS } from './tool-commands.ts';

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
  /** Works on the elements that are selected, and does nothing when all of them are locked. */
  readonly needsUnlocked?: boolean;
}

export function isEnabled({ edits, isEnabled }: BoardCommand, state: BoardState): boolean {
  return !(edits && state.readOnly) && (isEnabled?.(state) ?? true);
}

const ZOOM_STEP = 1.25;
const hasElements = ({ elementCount }: BoardState) => elementCount > 0;
const hasSelection = ({ selection }: BoardState) => selection.size > 0;
const hasUnlocked = ({ arrangeable }: BoardState) => arrangeable.unlocked > 0;

/** Whether the current tool can work without a pointer. A brush cannot. */
export const canAddInMiddle = ({ tool }: BoardState): boolean =>
  tool !== 'select' && tool !== 'eraser' && tool !== 'laser' && !isBrush(tool);

export const ADD_IN_MIDDLE: BoardCommand = {
  id: 'add-in-middle',
  label: 'Add to the middle of the screen',
  shortcuts: [{ key: 'enter' }],
  run: (engine) => engine.addInMiddle(),
  edits: true,
  isEnabled: canAddInMiddle,
};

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

const arranging = (
  action: ArrangeAction,
  label: string,
  ...shortcuts: readonly Shortcut[]
): BoardCommand => ({
  id: `arrange-${action}`,
  label,
  shortcuts,
  run: (engine) => engine.arrange(action),
  edits: true,
  isEnabled: ({ arrangeable }) => canArrange(action, arrangeable),
});

export const UNLOCK = arranging('unlock', 'Unlock', { key: 'l', mod: true, shift: true });

/** In the sections of the menu. */
export const ARRANGE_COMMANDS: readonly {
  readonly label: string;
  readonly commands: readonly BoardCommand[];
}[] = [
  {
    label: 'Order',
    commands: [
      arranging('front', 'Bring to front', { key: ']' }),
      arranging('back', 'Send to back', { key: '[' }),
    ],
  },
  {
    label: 'Group',
    commands: [
      arranging('group', 'Group', { key: 'g', mod: true }),
      arranging('ungroup', 'Ungroup', { key: 'g', mod: true, shift: true }),
    ],
  },
  {
    label: 'Lock',
    commands: [
      // The same keys: they lock while something is not locked, and then unlock.
      arranging('lock', 'Lock', { key: 'l', mod: true, shift: true }),
      UNLOCK,
    ],
  },
  {
    label: 'Align',
    commands: [
      arranging('left', 'Align left'),
      arranging('center', 'Align center'),
      arranging('right', 'Align right'),
      arranging('top', 'Align top'),
      arranging('middle', 'Align middle'),
      arranging('bottom', 'Align bottom'),
    ],
  },
  {
    label: 'Space evenly',
    commands: [
      arranging('spaceAcross', 'Space evenly across'),
      arranging('spaceDown', 'Space evenly down'),
    ],
  },
];

export const COMMANDS: readonly BoardCommand[] = [
  ...TOOL_COMMANDS,
  ADD_IN_MIDDLE,
  UNDO,
  REDO,
  {
    id: 'select-all',
    label: 'Select all',
    shortcuts: [{ key: 'a', mod: true }],
    run: (engine) => engine.selectAll(),
  },
  {
    id: 'find',
    label: 'Find text',
    shortcuts: [{ key: 'f', mod: true }],
    run: requestSearch,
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
    needsUnlocked: true,
    isEnabled: hasUnlocked,
  },
  {
    id: 'edit-text',
    label: 'Edit text',
    shortcuts: [{ key: 'enter' }],
    run: (engine) => engine.editSelection(),
    edits: true,
    needsUnlocked: true,
    // With another tool, Enter adds an element.
    isEnabled: (state) =>
      state.selection.size === 1 && hasUnlocked(state) && state.tool === 'select',
  },
  ...ARRANGE_COMMANDS.flatMap(({ commands }) => commands),
  ZOOM_IN,
  ZOOM_OUT,
  ZOOM_RESET,
  ZOOM_FIT,
  TOGGLE_GRID,
  {
    id: 'save-file',
    label: 'Save as a file',
    shortcuts: [],
    run: saveBoard,
    isEnabled: hasElements,
  },
  {
    id: 'open-file',
    label: 'Open a file',
    shortcuts: [],
    run: requestFile,
    edits: true,
  },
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
  {
    id: 'copy-image',
    label: 'Copy as image',
    shortcuts: [],
    run: (engine) => void copyImage(engine),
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
  const commands = COMMANDS.filter(({ shortcuts }) =>
    shortcuts.some((shortcut) => matches(event, shortcut)),
  );
  // Holding Enter would add an element, and then open its text.
  if (event.key === 'Enter' && event.repeat) return commands.length > 0;
  const command = commands.find((each) => isEnabled(each, engine.store.getState()));
  if (command) command.run(engine);
  else if (commands.some(({ needsUnlocked }) => needsUnlocked)) engine.tellLocked();
  return commands.length > 0;
}

const DIRECTIONS: Readonly<Record<string, Point>> = {
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
};
/** In world units, so four small steps are one square of the grid. */
const SMALL_STEP = GRID_SIZE / 4;

/** How far an arrow key moves the selection, or `null` for another key. */
export function nudgeOf({ key, shiftKey }: Pick<KeyboardEvent, 'key' | 'shiftKey'>): Point | null {
  const direction = DIRECTIONS[key];
  if (!direction) return null;
  const step = shiftKey ? GRID_SIZE : SMALL_STEP;
  return { x: direction.x * step, y: direction.y * step };
}

function matches(event: KeyboardEvent, { key, mod = false, shift = false }: Shortcut): boolean {
  if (event.altKey || event.key.toLowerCase() !== key) return false;
  if ((event.metaKey || event.ctrlKey) !== mod) return false;
  // Some keyboards need shift to type a symbol such as +.
  return event.shiftKey === shift || !/^[a-z]/.test(key);
}

export const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);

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
