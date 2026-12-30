import { Button, type ButtonProps } from '@gabiliz/forge-react/button';
import { Tooltip } from '@gabiliz/forge-react/tooltip';
import type { KeyboardEvent, ReactNode } from 'react';
import { useStore } from 'zustand';
import styles from './canvas-view.module.css';
import {
  type BoardCommand,
  canAddInMiddle,
  isEnabled,
  PALETTE_LABEL,
  REDO,
  shortcutLabel,
  TOGGLE_GRID,
  UNDO,
  ZOOM_FIT,
  ZOOM_IN,
  ZOOM_OUT,
  ZOOM_RESET,
} from './commands.ts';
import type { CanvasEngine } from './engine.ts';
import { ToolIcon } from './icons.tsx';
import { LookMenu } from './look-menu.tsx';
import type { Tool } from './machine.ts';
import { TOOL_COMMANDS } from './tool-commands.ts';

interface ControlsProps {
  engine: CanvasEngine;
}

interface ToolbarProps extends ControlsProps {
  onOpenPalette: () => void;
  /** Adds an element with the current tool, without a pointer. */
  onAdd: () => void;
}

export function Toolbar({ engine, onOpenPalette, onAdd }: ToolbarProps) {
  const active = useStore(engine.store, (state) => state.tool);
  const readOnly = useStore(engine.store, (state) => state.readOnly);
  /** Enter chooses a tool, and Enter again uses it. The focus is still on the button. */
  const addWithEnter = (event: KeyboardEvent, tool: Tool) => {
    const state = engine.store.getState();
    if (event.key !== 'Enter' || state.tool !== tool || !canAddInMiddle(state)) return;
    event.preventDefault();
    if (!event.repeat) onAdd();
  };
  return (
    <div className={`${styles.controls} ${styles.top}`}>
      {readOnly ? (
        <p className={styles.readOnly}>View only</p>
      ) : (
        <fieldset className={styles.group} aria-label="Tools">
          {TOOL_COMMANDS.map((command) => (
            <CommandButton
              key={command.id}
              engine={engine}
              command={command}
              aria-pressed={command.tool === active}
              onKeyDown={(event) => addWithEnter(event, command.tool)}
            >
              <ToolIcon tool={command.tool} />
            </CommandButton>
          ))}
        </fieldset>
      )}
      <ControlButton
        onClick={onOpenPalette}
        aria-label={`Commands ${PALETTE_LABEL}`}
        aria-haspopup="dialog"
      >
        {PALETTE_LABEL}
      </ControlButton>
    </div>
  );
}

export function ViewControls({ engine }: ControlsProps) {
  const zoom = useStore(engine.store, (state) => state.camera.zoom);
  const grid = useStore(engine.store, (state) => state.grid);
  const readOnly = useStore(engine.store, (state) => state.readOnly);
  const percentage = `${Math.round(zoom * 100)}%`;
  return (
    <div className={`${styles.controls} ${styles.bottom}`}>
      <fieldset className={styles.group} aria-label="Zoom">
        <CommandButton engine={engine} command={ZOOM_OUT}>
          −
        </CommandButton>
        <CommandButton
          engine={engine}
          command={ZOOM_RESET}
          className={styles.level}
          aria-label={`Zoom ${percentage}, reset to 100%`}
        >
          {percentage}
        </CommandButton>
        <CommandButton engine={engine} command={ZOOM_IN}>
          +
        </CommandButton>
        <CommandButton engine={engine} command={ZOOM_FIT}>
          Fit
        </CommandButton>
      </fieldset>
      <CommandButton engine={engine} command={TOGGLE_GRID} aria-pressed={grid}>
        Grid
      </CommandButton>
      {!readOnly && <LookMenu engine={engine} />}
      {!readOnly && (
        <fieldset className={styles.group} aria-label="History">
          <CommandButton engine={engine} command={UNDO}>
            Undo
          </CommandButton>
          <CommandButton engine={engine} command={REDO}>
            Redo
          </CommandButton>
        </fieldset>
      )}
    </div>
  );
}

/** Under the toolbar while a tool waits, because Enter is not something that people would guess. */
export function AddHint({ engine, onAdd }: ControlsProps & { onAdd: () => void }) {
  const visible = useStore(engine.store, canAddInMiddle);
  const connects = useStore(
    engine.store,
    ({ tool, selection }) => tool === 'arrow' && selection.size === 2,
  );
  if (!visible) return null;
  return (
    <div className={`${styles.controls} ${styles.hint}`}>
      <p>Click or drag on the board, or</p>
      <ControlButton onClick={onAdd}>
        {connects ? 'connect the two selected (Enter)' : 'add to the middle (Enter)'}
      </ControlButton>
    </div>
  );
}

function CommandButton({
  engine,
  command,
  children,
  ...props
}: ControlsProps & ButtonProps & { command: BoardCommand; children: ReactNode }) {
  const enabled = useStore(engine.store, (state) => isEnabled(command, state));
  return (
    <Tooltip content={`${command.label} (${shortcutLabel(command)})`}>
      <ControlButton
        aria-label={command.label}
        // Stays focusable, so the keyboard focus is not lost after the last undo.
        aria-disabled={!enabled}
        onClick={() => enabled && command.run(engine)}
        {...props}
      >
        {children}
      </ControlButton>
    </Tooltip>
  );
}

/** A click does not move the focus here, so holding space still pans afterwards. */
function ControlButton(props: ButtonProps) {
  return (
    <Button variant="ghost" size="sm" onMouseDown={(event) => event.preventDefault()} {...props} />
  );
}
