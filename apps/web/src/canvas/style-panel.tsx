import { Button } from '@gabiliz/forge-react/button';
import { useEffect, useId, useReducer, useState } from 'react';
import { useStore } from 'zustand';
import { CODE_THEMES, LANGUAGES } from './code-themes.ts';
import { ColorPicker, keepFocus } from './color-picker.tsx';
import type { CanvasEngine } from './engine.ts';
import type { ShapeTool } from './machine.ts';
import { AUTO, FILL_COLORS, HIGHLIGHTER_COLORS, LINE_COLORS, NO_FILL } from './palette.ts';
import styles from './style-panel.module.css';
import {
  type Dash,
  dashPattern,
  type ElementStyle,
  type StyleKey,
  styleKeys,
  styleOf,
  toolOf,
  WIDTHS,
} from './styles.ts';

const WIDTH_LABELS = ['Thin', 'Medium', 'Thick'];
const DASHES: readonly { value: Dash; label: string }[] = [
  { value: 'solid', label: 'Solid' },
  { value: 'dashed', label: 'Dashed' },
  { value: 'dotted', label: 'Dotted' },
];

/** Dragging the middle of an arrow gives any curve. These need no dragging. */
const CURVES = [
  { value: 0, label: 'Straight', path: 'M5 8h22' },
  { value: -0.25, label: 'Curved to the left', path: 'M5 12Q16 0 27 12' },
  { value: 0.25, label: 'Curved to the right', path: 'M5 4Q16 16 27 4' },
];

/** The same breakpoint as in the CSS of the canvas, where the panel would hide much of the board. */
const HAS_ROOM = '(min-width: 70rem)';

/** The look of what is selected, or of what the current tool is about to draw. */
export function StylePanel({ engine }: { engine: CanvasEngine }) {
  const [open, setOpen] = useState(() => window.matchMedia(HAS_ROOM).matches);
  const contentId = useId();
  const current = useCurrentStyle(engine);
  if (!current) return null;
  const { tools, style } = current;
  const has = (key: StyleKey) => tools.some((tool) => styleKeys(tool).includes(key));
  const isOnly = (tool: ShapeTool) => tools.every((each) => each === tool);
  const isMixed = (key: StyleKey) => style[key] === undefined;
  const set = (change: Partial<ElementStyle>) => engine.setStyle(change);
  const color = (key: 'fill' | 'stroke' | 'color') => style[key] ?? null;

  return (
    <section className={styles.panel} aria-label="Style">
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={open}
        aria-controls={open ? contentId : undefined}
        onMouseDown={keepFocus}
        onClick={() => setOpen(!open)}
      >
        Style
        <svg aria-hidden="true" className={styles.chevron} viewBox="0 0 16 16">
          <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </Button>
      {open && (
        <div id={contentId} className={styles.content}>
          {has('fill') && (
            <ColorPicker
              label="Fill"
              colors={isOnly('sticky') ? FILL_COLORS : [NO_FILL, ...FILL_COLORS]}
              value={color('fill')}
              onChange={(fill) => set({ fill })}
            />
          )}
          {has('stroke') && (
            <ColorPicker
              label="Line"
              colors={isOnly('highlighter') ? HIGHLIGHTER_COLORS : LINE_COLORS}
              value={color('stroke')}
              onChange={(stroke) => set({ stroke })}
            />
          )}
          {has('strokeWidth') && (
            <fieldset className={styles.field}>
              <legend>Thickness</legend>
              <div className={styles.options}>
                {WIDTH_LABELS.map((label, index) => (
                  <LineOption
                    key={label}
                    label={label}
                    width={2 + index * 2}
                    pressed={
                      !isMixed('strokeWidth') &&
                      tools.every((tool) => widthOf(tool, index) === style.strokeWidth)
                    }
                    onClick={() => engine.setThickness(index)}
                  />
                ))}
              </div>
            </fieldset>
          )}
          {has('dash') && (
            <fieldset className={styles.field}>
              <legend>Line style</legend>
              <div className={styles.options}>
                {DASHES.map(({ value, label }) => (
                  <LineOption
                    key={value}
                    label={label}
                    width={3}
                    dash={value}
                    pressed={style.dash === value}
                    onClick={() => set({ dash: value })}
                  />
                ))}
              </div>
            </fieldset>
          )}
          {has('bend') && (
            <fieldset className={styles.field}>
              <legend>Curve</legend>
              <div className={styles.options}>
                {CURVES.map(({ value, label, path }) => (
                  <LineOption
                    key={label}
                    label={label}
                    width={2}
                    path={path}
                    pressed={style.bend !== undefined && Math.sign(style.bend) === Math.sign(value)}
                    onClick={() => set({ bend: value })}
                  />
                ))}
              </div>
            </fieldset>
          )}
          {has('language') && (
            <Choice
              label="Language"
              options={LANGUAGES}
              value={style.language}
              onChange={(language) => set({ language })}
            />
          )}
          {has('theme') && (
            <Choice
              label="Code theme"
              options={THEMES}
              value={style.theme}
              onChange={(theme) => set({ theme })}
            />
          )}
          {has('color') && (
            <ColorPicker
              label="Text"
              colors={[AUTO, ...LINE_COLORS]}
              value={color('color')}
              onChange={(value) => set({ color: value })}
            />
          )}
        </div>
      )}
    </section>
  );
}

const THEMES = Object.entries(CODE_THEMES).map(([value, { label }]) => ({ value, label }));

function Choice({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { readonly value: string; readonly label: string }[];
  value: string | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <label className={styles.choice}>
      {label}
      <select value={value ?? ''} onChange={(event) => onChange(event.target.value)}>
        {/* Several blocks with different ones, or one that only a newer version has. */}
        {!options.some((option) => option.value === value) && (
          <option value={value ?? ''}>{value ?? 'Mixed'}</option>
        )}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

const widthOf = (tool: ShapeTool, index: number) => WIDTHS[tool][index];

function LineOption({
  label,
  width,
  dash = 'solid',
  path = 'M5 8h22',
  pressed,
  onClick,
}: {
  label: string;
  width: number;
  dash?: Dash;
  path?: string;
  pressed: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={styles.option}
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      onMouseDown={keepFocus}
      onClick={onClick}
    >
      <svg aria-hidden="true" viewBox="0 0 32 16">
        <path
          d={path}
          fill="none"
          stroke="currentColor"
          strokeWidth={width}
          strokeLinecap="round"
          strokeDasharray={dashPattern(dash, width).join(' ')}
        />
      </svg>
    </button>
  );
}

interface CurrentStyle {
  readonly tools: readonly ShapeTool[];
  /** Without what is not the same in all of the selection. */
  readonly style: Partial<ElementStyle>;
}

function useCurrentStyle(engine: CanvasEngine): CurrentStyle | null {
  const { readOnly, selection, styles, tool } = useStore(engine.store);
  const [, render] = useReducer((count: number) => count + 1, 0);
  // The store does not change when only the elements do.
  useEffect(
    () =>
      engine.onElementsChange(({ changed }) => {
        const { selection } = engine.store.getState();
        if (changed.some(({ id }) => selection.has(id))) render();
      }),
    [engine],
  );
  if (readOnly) return null;
  if (tool !== 'select') return { tools: [tool], style: styles[tool] };
  const tools = new Set<ShapeTool>();
  const values = new Map<StyleKey, unknown>();
  for (const id of selection) {
    const element = engine.savedElements.get(id);
    if (!element) continue;
    tools.add(toolOf(element));
    for (const [key, value] of Object.entries(styleOf(element)) as [StyleKey, unknown][])
      values.set(key, values.has(key) && values.get(key) !== value ? undefined : value);
  }
  return tools.size === 0 ? null : { tools: [...tools], style: Object.fromEntries(values) };
}
