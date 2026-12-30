import { Button } from '@gabiliz/forge-react/button';
import { Popover, PopoverContent, PopoverTrigger } from '@gabiliz/forge-react/popover';
import { useStore } from 'zustand';
import type { Arrangeable } from './arrange.ts';
import styles from './arrange-menu.module.css';
import { ARRANGE_COMMANDS, isEnabled, shortcutLabel } from './commands.ts';
import { ControlIcon } from './control-icons.tsx';
import type { CanvasEngine } from './engine.ts';

/** Order, groups, locks and alignment, for what is selected. */
export function ArrangeMenu({ engine }: { engine: CanvasEngine }) {
  const visible = useStore(
    engine.store,
    ({ readOnly, selection }) => !readOnly && selection.size > 0,
  );
  return visible && <Menu engine={engine} />;
}

function Menu({ engine }: { engine: CanvasEngine }) {
  const arrangeable = useStore(engine.store, (state) => state.arrangeable);
  return (
    <Popover placement="top">
      <PopoverTrigger variant="ghost" size="sm" className={styles.trigger}>
        <ControlIcon name="arrange" />
        <span>Arrange</span>
      </PopoverTrigger>
      <PopoverContent aria-label="Arrange" className={styles.menu}>
        <p className={styles.state}>{describeLocks(arrangeable)}</p>
        {ARRANGE_COMMANDS.map(({ label, commands }) => (
          <fieldset key={label} className={styles.section}>
            <legend>{label}</legend>
            <div className={styles.commands} data-section={label}>
              {commands.map((command) => {
                const enabled = isEnabled(command, engine.store.getState());
                const shortcut = shortcutLabel(command);
                return (
                  <Button
                    key={command.id}
                    variant="outline"
                    size="sm"
                    // Stays focusable, because the click that locks also disables the button.
                    aria-disabled={!enabled}
                    onClick={() => enabled && command.run(engine)}
                  >
                    {command.label}
                    {shortcut && (
                      <span aria-hidden="true" className={styles.shortcut}>
                        {shortcut}
                      </span>
                    )}
                  </Button>
                );
              })}
            </div>
          </fieldset>
        ))}
      </PopoverContent>
    </Popover>
  );
}

function describeLocks({ locked, unlocked }: Arrangeable): string {
  if (locked === 0) return 'Not locked';
  return unlocked === 0 ? 'Locked' : `${locked} of ${locked + unlocked} locked`;
}
