import { Button } from '@gabiliz/forge-react/button';
import { Popover, PopoverContent, PopoverTrigger } from '@gabiliz/forge-react/popover';
import { Switch } from '@gabiliz/forge-react/switch';
import { useStore } from 'zustand';
import { ColorPicker, swatchStyle } from './color-picker.tsx';
import type { CanvasEngine } from './engine.ts';
import { BACKGROUND_COLORS, BACKGROUNDS, GRID_COLORS } from './palette.ts';
import styles from './style-panel.module.css';

/** The look of the board itself. Everyone on it sees the same. */
export function BackgroundMenu({ engine }: { engine: CanvasEngine }) {
  const settings = useStore(engine.store, (state) => state.settings);
  return (
    <Popover placement="top">
      <PopoverTrigger variant="ghost" size="sm" aria-label="Board background">
        <span
          aria-hidden="true"
          className={styles.background}
          data-value={settings.background}
          style={swatchStyle(settings.background)}
        />
      </PopoverTrigger>
      <PopoverContent aria-label="Board background" className={styles.menu}>
        <p className={styles.note}>Everyone on the board sees it.</p>
        <div className={styles.presets}>
          {BACKGROUNDS.map((preset) => (
            <Button
              key={preset.label}
              variant="outline"
              size="sm"
              onClick={() => engine.changeSettings(preset.settings)}
            >
              {preset.label}
            </Button>
          ))}
        </div>
        <ColorPicker
          label="Background"
          colors={BACKGROUND_COLORS}
          value={settings.background}
          onChange={(background) => engine.changeSettings({ background })}
        />
        <Switch
          label="Show the grid"
          checked={settings.grid}
          onChange={(event) => engine.changeSettings({ grid: event.target.checked })}
        />
        <ColorPicker
          label="Grid"
          colors={GRID_COLORS}
          value={settings.gridColor}
          onChange={(gridColor) => engine.changeSettings({ gridColor, grid: true })}
        />
      </PopoverContent>
    </Popover>
  );
}
