import type { BoardSettings } from '@canvasly/shared';
import { Button } from '@gabiliz/forge-react/button';
import { Popover, PopoverContent, PopoverTrigger } from '@gabiliz/forge-react/popover';
import { Switch } from '@gabiliz/forge-react/switch';
import { type CSSProperties, useEffect, useId } from 'react';
import { useStore } from 'zustand';
import { ColorPicker, swatchStyle } from './color-picker.tsx';
import type { CanvasEngine } from './engine.ts';
import { fontFamily } from './fonts.ts';
import { BACKGROUND_COLORS, BACKGROUNDS, GRID_COLORS } from './palette.ts';
import styles from './style-panel.module.css';

type Shapes = Pick<BoardSettings, 'lines' | 'corners' | 'font'>;

const THEMES: readonly { label: string; settings: Shapes }[] = [
  { label: 'Clean', settings: { lines: 'clean', corners: 'square', font: 'sans' } },
  { label: 'Sketch', settings: { lines: 'sketch', corners: 'soft', font: 'hand' } },
  { label: 'Playful', settings: { lines: 'clean', corners: 'round', font: 'rounded' } },
];

const LINES = [
  { value: 'clean', label: 'Clean' },
  { value: 'sketch', label: 'By hand' },
] as const;
const CORNERS = [
  { value: 'square', label: 'Square' },
  { value: 'soft', label: 'Soft' },
  { value: 'round', label: 'Round' },
] as const;
const FONTS = [
  { value: 'sans', label: 'Simple' },
  { value: 'hand', label: 'By hand' },
  { value: 'rounded', label: 'Rounded' },
] as const;

/** The look of the board itself. Everyone on it sees the same. */
export function LookMenu({ engine }: { engine: CanvasEngine }) {
  const settings = useStore(engine.store, (state) => state.settings);
  const change = (next: Partial<BoardSettings>) => engine.changeSettings(next);
  return (
    <Popover placement="top">
      <PopoverTrigger variant="ghost" size="sm" aria-label="Board look">
        <span
          aria-hidden="true"
          className={styles.background}
          data-value={settings.background}
          style={swatchStyle(settings.background)}
        />
      </PopoverTrigger>
      <PopoverContent aria-label="Board look" className={styles.menu}>
        <p className={styles.note}>Everyone on the board sees it.</p>
        <Presets label="Theme" presets={THEMES} settings={settings} onChange={change} />
        <Options
          label="Lines"
          options={LINES}
          value={settings.lines}
          onChange={(lines) => change({ lines })}
        />
        <Options
          label="Corners"
          options={CORNERS}
          value={settings.corners}
          onChange={(corners) => change({ corners })}
          unset="Not chosen yet: square shapes, soft menus."
        />
        <Options
          label="Font"
          options={FONTS}
          value={settings.font}
          onChange={(font) => change({ font })}
          styleOf={(font) => ({ fontFamily: fontFamily(font, 'inherit') })}
        />
        <Presets label="Background" presets={BACKGROUNDS} settings={settings} onChange={change} />
        <ColorPicker
          label="Background color"
          colors={BACKGROUND_COLORS}
          value={settings.background}
          onChange={(background) => change({ background })}
        />
        <Switch
          label="Show the grid"
          checked={settings.grid}
          onChange={(event) => change({ grid: event.target.checked })}
        />
        <ColorPicker
          label="Grid color"
          colors={GRID_COLORS}
          value={settings.gridColor}
          onChange={(gridColor) => change({ gridColor, grid: true })}
        />
      </PopoverContent>
    </Popover>
  );
}

/** Several settings in one click. */
function Presets({
  label,
  presets,
  settings,
  onChange,
}: {
  label: string;
  presets: readonly { readonly label: string; readonly settings: Partial<BoardSettings> }[];
  settings: BoardSettings;
  onChange: (settings: Partial<BoardSettings>) => void;
}) {
  return (
    <fieldset className={styles.field}>
      <legend>{label}</legend>
      <div className={styles.presets}>
        {presets.map((preset) => (
          <Button
            key={preset.label}
            variant="outline"
            size="sm"
            aria-pressed={Object.entries(preset.settings).every(
              ([key, value]) => settings[key as keyof BoardSettings] === value,
            )}
            onClick={() => onChange(preset.settings)}
          >
            {preset.label}
          </Button>
        ))}
      </div>
    </fieldset>
  );
}

function Options<T extends string>({
  label,
  options,
  value,
  onChange,
  styleOf,
  unset,
}: {
  label: string;
  options: readonly { readonly value: T; readonly label: string }[];
  value: T | undefined;
  onChange: (value: T) => void;
  styleOf?: (value: T) => CSSProperties;
  /** What the board looks like while nobody has chosen. */
  unset?: string;
}) {
  const noteId = useId();
  const note = value === undefined ? unset : undefined;
  return (
    <fieldset className={styles.field} aria-describedby={note && noteId}>
      <legend>{label}</legend>
      <div className={styles.options}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className={styles.option}
            style={styleOf?.(option.value)}
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
      {note && (
        <p id={noteId} className={styles.note}>
          {note}
        </p>
      )}
    </fieldset>
  );
}

/**
 * Gives the interface the corners and the font of the board, by changing the variables of Forge UI.
 * On the body, because dialogs are not inside of the board. `app.css` has the values.
 */
export function useBoardLook(engine: CanvasEngine): void {
  const corners = useStore(engine.store, (state) => state.settings.corners);
  const font = useStore(engine.store, (state) => state.settings.font);
  useEffect(() => {
    const { body } = document;
    // Until someone chooses, the interface keeps the corners of the theme.
    if (corners) body.dataset.boardCorners = corners;
    body.dataset.boardFont = font;
    return () => {
      delete body.dataset.boardCorners;
      delete body.dataset.boardFont;
    };
  }, [corners, font]);
}
