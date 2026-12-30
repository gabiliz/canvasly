import type { BoardSettings, LookName } from '@canvasly/shared';
import { Popover, PopoverContent, PopoverTrigger } from '@gabiliz/forge-react/popover';
import { type CSSProperties, useEffect, useId } from 'react';
import { useStore } from 'zustand';
import { ColorPicker } from './color-picker.tsx';
import { ControlIcon } from './control-icons.tsx';
import type { CanvasEngine } from './engine.ts';
import { fontFamily } from './fonts.ts';
import styles from './look-menu.module.css';
import { LookPreview } from './look-preview.tsx';
import { LOOKS } from './looks.ts';
import { BACKGROUND_COLORS, GRID_COLORS, type Swatch } from './palette.ts';
import panel from './style-panel.module.css';

const LOOK_NAMES = Object.keys(LOOKS) as LookName[];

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
  { value: 'mono', label: 'Mono' },
] as const;
const GRIDS = [
  { value: 'none', label: 'None' },
  { value: 'dots', label: 'Dots' },
  { value: 'lines', label: 'Lines' },
  { value: 'ruled', label: 'Ruled' },
] as const;

/** The look of the board itself. Everyone on it sees the same. */
export function LookMenu({ engine }: { engine: CanvasEngine }) {
  const settings = useStore(engine.store, (state) => state.settings);
  const change = (next: Partial<BoardSettings>) => engine.changeSettings(next);
  return (
    <Popover placement="bottom">
      <PopoverTrigger variant="ghost" size="sm" className={styles.trigger}>
        <ControlIcon name="style" />
        <span>Board style</span>
      </PopoverTrigger>
      <PopoverContent aria-label="Board style" className={panel.menu}>
        <p className={panel.note}>Everyone on the board sees it.</p>
        <Looks settings={settings} onChange={change} />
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
        <Options
          label="Grid"
          options={GRIDS}
          // Without a kind, it has the lines of before there were others.
          value={settings.grid ? (settings.gridStyle ?? 'lines') : 'none'}
          onChange={(gridStyle) =>
            // The kind stays, for who shows the grid only for themselves.
            change(gridStyle === 'none' ? { grid: false } : { gridStyle, grid: true })
          }
        />
        <details className={styles.more}>
          <summary>More colors</summary>
          <ColorPicker
            label="Background color"
            colors={withLookColor(BACKGROUND_COLORS, settings.look, 'background')}
            value={settings.background}
            onChange={(background) => change({ background })}
          />
          <ColorPicker
            label="Grid color"
            colors={withLookColor(GRID_COLORS, settings.look, 'gridColor')}
            value={settings.gridColor}
            onChange={(gridColor) => change({ gridColor, grid: true })}
          />
        </details>
      </PopoverContent>
    </Popover>
  );
}

/** Each writes all of the settings in one step. After changing one of them, none is chosen. */
function Looks({
  settings,
  onChange,
}: {
  settings: BoardSettings;
  onChange: (settings: BoardSettings) => void;
}) {
  return (
    <fieldset className={`${panel.field} ${styles.looks}`} aria-label="Look">
      {LOOK_NAMES.map((name) => (
        <button
          key={name}
          type="button"
          className={styles.look}
          aria-pressed={hasLook(settings, name)}
          onClick={() => onChange(LOOKS[name].settings)}
        >
          <LookPreview look={name} />
          {LOOKS[name].label}
        </button>
      ))}
    </fieldset>
  );
}

/** Also offers the color of the look, which would show as some other color. The rest are few. */
function withLookColor(
  colors: readonly Swatch[],
  look: LookName | undefined,
  key: 'background' | 'gridColor',
): readonly Swatch[] {
  if (!look) return colors;
  const { label, settings } = LOOKS[look];
  const value = settings[key];
  return colors.some((color) => color.value === value) ? colors : [...colors, { value, label }];
}

const hasLook = (settings: BoardSettings, name: LookName): boolean =>
  Object.entries(LOOKS[name].settings).every(
    ([key, value]) => settings[key as keyof BoardSettings] === value,
  );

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
    <fieldset className={`${panel.field} ${styles.row}`} aria-describedby={note && noteId}>
      <legend>{label}</legend>
      <div className={panel.options}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className={panel.option}
            style={styleOf?.(option.value)}
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
      {note && (
        <p id={noteId} className={panel.note}>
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
