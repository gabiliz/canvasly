import { Button, type ButtonProps } from '@gabiliz/forge-react/button';
import { Popover, PopoverContent, PopoverTrigger } from '@gabiliz/forge-react/popover';
import { Tooltip } from '@gabiliz/forge-react/tooltip';
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { ArrangeMenu } from './arrange-menu.tsx';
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
import { ControlIcon } from './control-icons.tsx';
import type { CanvasEngine } from './engine.ts';
import { ToolIcon } from './icons.tsx';
import { isArrowTool, type Tool } from './machine.ts';
import { TOOL_COMMANDS } from './tool-commands.ts';
import { useToolsThatFit } from './toolbar-fit.ts';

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
  const rail = useRef<HTMLDivElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const count = useToolsThatFit(rail, toolbar, TOOL_COMMANDS.length);
  const hidden = TOOL_COMMANDS.slice(count);
  /** Enter chooses a tool, and Enter again uses it. The focus is still on the button. */
  const addWithEnter = (event: KeyboardEvent, tool: Tool) => {
    const state = engine.store.getState();
    if (event.key !== 'Enter' || state.tool !== tool || !canAddInMiddle(state)) return;
    event.preventDefault();
    if (!event.repeat) onAdd();
  };
  return (
    <div ref={rail} className={styles.rail}>
      <div ref={toolbar} className={`${styles.controls} ${styles.toolbar}`}>
        {readOnly ? (
          <p className={styles.readOnly}>View only</p>
        ) : (
          <fieldset className={styles.group} aria-label="Tools">
            {TOOL_COMMANDS.slice(0, count).map((command) => (
              <CommandButton
                key={command.id}
                engine={engine}
                command={command}
                className={styles.icon}
                aria-pressed={command.tool === active}
                onKeyDown={(event) => addWithEnter(event, command.tool)}
              >
                <ToolIcon tool={command.tool} />
              </CommandButton>
            ))}
            {hidden.length > 0 && (
              <MoreTools engine={engine} tools={hidden} onKeyDown={addWithEnter} />
            )}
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
    </div>
  );
}

/** The tools that do not fit in the toolbar. While one of them is in use, the button shows it. */
function MoreTools({
  engine,
  tools,
  onKeyDown,
}: ControlsProps & {
  tools: typeof TOOL_COMMANDS;
  onKeyDown: (event: KeyboardEvent, tool: Tool) => void;
}) {
  const active = useStore(engine.store, (state) => state.tool);
  const current = tools.find((command) => command.tool === active);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const chosenWithPointer = useRef(false);
  const label = current ? `More tools, ${current.label} selected` : 'More tools';

  // The popover gives the focus back to its button. After a click it belongs to the board, as with
  // the other tools. This runs after the popover has done its part.
  useEffect(() => {
    if (open || !chosenWithPointer.current) return;
    chosenWithPointer.current = false;
    trigger.current?.blur();
  }, [open]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip content={label}>
        <PopoverTrigger
          ref={trigger}
          variant="ghost"
          size="sm"
          className={styles.icon}
          aria-label={label}
          data-current={current ? true : undefined}
          onMouseDown={(event) => event.preventDefault()}
          onKeyDown={(event) => current && onKeyDown(event, current.tool)}
        >
          {current ? <ToolIcon tool={current.tool} /> : <ControlIcon name="more" />}
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent aria-label="More tools" className={styles.more}>
        {tools.map((command) => (
          <ControlButton
            key={command.id}
            aria-pressed={command.tool === active}
            onClick={(event) => {
              command.run(engine);
              // A click from the keyboard has no count.
              chosenWithPointer.current = event.detail > 0;
              setOpen(false);
            }}
          >
            <ToolIcon tool={command.tool} />
            {command.label}
          </ControlButton>
        ))}
      </PopoverContent>
    </Popover>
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
        <CommandButton engine={engine} command={ZOOM_OUT} className={styles.icon}>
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
        <CommandButton engine={engine} command={ZOOM_IN} className={styles.icon}>
          +
        </CommandButton>
        <CommandButton engine={engine} command={ZOOM_FIT} className={styles.icon}>
          <ControlIcon name="fit" />
        </CommandButton>
      </fieldset>
      <CommandButton
        engine={engine}
        command={TOGGLE_GRID}
        className={styles.icon}
        aria-pressed={grid}
      >
        <ControlIcon name="grid" />
      </CommandButton>
      {!readOnly && (
        <fieldset className={`${styles.group} ${styles.separated}`} aria-label="History">
          <CommandButton engine={engine} command={UNDO} className={styles.icon}>
            <ControlIcon name="undo" />
          </CommandButton>
          <CommandButton engine={engine} command={REDO} className={styles.icon}>
            <ControlIcon name="redo" />
          </CommandButton>
        </fieldset>
      )}
      <ArrangeMenu engine={engine} />
    </div>
  );
}

/** Under the toolbar while a tool waits, because Enter is not something that people would guess. */
export function AddHint({ engine, onAdd }: ControlsProps & { onAdd: () => void }) {
  const visible = useStore(engine.store, canAddInMiddle);
  const connects = useStore(
    engine.store,
    ({ tool, selection }) => isArrowTool(tool) && selection.size === 2,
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
