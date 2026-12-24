import { Combobox } from '@gabiliz/forge-react/combobox';
import { Dialog, DialogContent, DialogTitle } from '@gabiliz/forge-react/dialog';
import { useRef } from 'react';
import { type BoardCommand, COMMANDS, isEnabled, shortcutLabel } from './commands.ts';
import type { CanvasEngine } from './engine.ts';

interface CommandPaletteProps {
  engine: CanvasEngine;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function withShortcut(command: BoardCommand): string {
  const shortcut = shortcutLabel(command);
  return shortcut ? `${command.label} (${shortcut})` : command.label;
}

export function CommandPalette({ engine, open, onOpenChange }: CommandPaletteProps) {
  const input = useRef<HTMLInputElement>(null);
  const state = engine.store.getState();
  const items = COMMANDS.filter(({ edits }) => !(edits && state.readOnly)).map((command) => ({
    value: command.id,
    label: withShortcut(command),
    disabled: !isEnabled(command, state),
  }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent initialFocus={input}>
        <DialogTitle>Commands</DialogTitle>
        <Combobox
          ref={input}
          label="Search for a command"
          items={items}
          value={null}
          onValueChange={(id) => {
            const command = COMMANDS.find((each) => each.id === id);
            if (!command) return;
            onOpenChange(false);
            command.run(engine);
          }}
          emptyMessage="No commands found"
        />
      </DialogContent>
    </Dialog>
  );
}
