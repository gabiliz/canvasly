import { Button } from '@gabiliz/forge-react/button';
import {
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from 'react';
import { useStore } from 'zustand';
import { CODE_THEMES, LANGUAGES } from './code-themes.ts';
import { ColorPicker, keepFocus } from './color-picker.tsx';
import { type ArrowEnd, type Head, isFrame } from './elements.ts';
import type { CanvasEngine } from './engine.ts';
import { isArrowTool, isShapeTool, type ShapeTool } from './machine.ts';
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
  toolStyle,
  widthsOf,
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
const RIGHT_ANGLES = 'M5 13h11v-10h11';

/** Drawn at the end of a line. */
const HEADS: readonly { value: Head; label: string; path: string; filled?: string }[] = [
  { value: 'none', label: 'No head', path: 'M5 8h22' },
  { value: 'arrow', label: 'Arrow', path: 'M5 8h22M21 3l6 5-6 5' },
  { value: 'triangle', label: 'Triangle', path: 'M5 8h13', filled: 'M17 2.5L28 8l-11 5.5z' },
  {
    value: 'dot',
    label: 'Dot',
    path: 'M5 8h13',
    filled: 'M28 8a4.5 4.5 0 1 1-9 0a4.5 4.5 0 1 1 9 0',
  },
  { value: 'bar', label: 'Bar', path: 'M5 8h22M27 2.5v11' },
];

/** Medium is what text and notes always had, and small what code had. */
const TEXT_SIZES = [
  { value: 16, short: 'S', label: 'Small' },
  { value: 20, short: 'M', label: 'Medium' },
  { value: 28, short: 'L', label: 'Large' },
  { value: 36, short: 'XL', label: 'Extra large' },
];
const OPACITIES = [0.25, 0.5, 0.75, 1];

/** The same breakpoint as in the CSS of the canvas, where the panel would hide much of the board. */
const HAS_ROOM = '(min-width: 70rem)';

interface StylePanelProps {
  engine: CanvasEngine;
  /** The panel went away with the focus in it. This function has to stay the same. */
  onFocusLost: () => void;
}

/** The look of what is selected, or of what the current tool is about to draw. */
export function StylePanel({ engine, onFocusLost }: StylePanelProps) {
  const [open, setOpen] = useState(() => window.matchMedia(HAS_ROOM).matches);
  const contentId = useId();
  const current = useCurrentStyle(engine);
  const look = useStore(engine.store, ({ settings }) => settings.look);
  if (!current) return null;
  const { keys, tools, style } = current;
  const has = (key: StyleKey) => keys.has(key);
  const isOnly = (tool: ShapeTool) => tools.every((each) => each === tool);
  const isMixed = (key: StyleKey) => style[key] === undefined;
  const set = (change: Partial<ElementStyle>) => engine.setStyle(change);
  const setHead = (head: Partial<Record<'startHead' | 'endHead', Head>>) => {
    const [tool] = tools;
    if (engine.store.getState().tool === 'select' || !tool || !isArrowTool(tool)) {
      set(head);
      return;
    }
    // Nothing is drawn yet, so it is the tool that turns from a line into an arrow, or back.
    engine.setToolHeads(head);
  };
  const color = (key: 'fill' | 'stroke' | 'color') => style[key] ?? null;

  return (
    <Panel onFocusLost={onFocusLost}>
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
                      tools.every((tool) => widthsOf(tool, look)[index] === style.strokeWidth)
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
                    pressed={
                      style.route === null &&
                      style.bend !== undefined &&
                      Math.sign(style.bend) === Math.sign(value)
                    }
                    onClick={() => set({ bend: value, route: null })}
                  />
                ))}
                <LineOption
                  label="Right angles"
                  width={2}
                  path={RIGHT_ANGLES}
                  pressed={style.route === 'elbow'}
                  onClick={() => set({ route: 'elbow' })}
                />
              </div>
            </fieldset>
          )}
          {has('startHead') && (
            <HeadChoice
              at="start"
              value={style.startHead}
              onChange={(startHead) => setHead({ startHead })}
            />
          )}
          {has('endHead') && (
            <HeadChoice
              at="end"
              value={style.endHead}
              onChange={(endHead) => setHead({ endHead })}
            />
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
          {has('fontSize') && (
            <fieldset className={styles.field}>
              <legend>Text size</legend>
              <div className={styles.options}>
                {TEXT_SIZES.map(({ value, short, label }) => (
                  <Option
                    key={label}
                    label={label}
                    pressed={style.fontSize === value}
                    onClick={() => set({ fontSize: value })}
                  >
                    {short}
                  </Option>
                ))}
              </div>
            </fieldset>
          )}
          <fieldset className={styles.field}>
            <legend>Opacity</legend>
            <div className={styles.options}>
              {OPACITIES.map((value) => (
                <Option
                  key={value}
                  label={`${value * 100}%`}
                  pressed={style.opacity === value}
                  onClick={() => set({ opacity: value })}
                >
                  {value * 100}%
                </Option>
              ))}
            </div>
          </fieldset>
        </div>
      )}
    </Panel>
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

function HeadChoice({
  at,
  value,
  onChange,
}: {
  at: ArrowEnd;
  value: Head | undefined;
  onChange: (head: Head) => void;
}) {
  return (
    <fieldset className={styles.field}>
      <legend>{at === 'start' ? 'Start of the line' : 'End of the line'}</legend>
      <div className={styles.options}>
        {HEADS.map(({ value: head, label, path, filled }) => (
          <LineOption
            key={head}
            label={label}
            width={2}
            path={path}
            filled={filled}
            mirrored={at === 'start'}
            pressed={value === head}
            onClick={() => onChange(head)}
          />
        ))}
      </div>
    </fieldset>
  );
}

function LineOption({
  label,
  width,
  dash = 'solid',
  path = 'M5 8h22',
  filled,
  mirrored = false,
  pressed,
  onClick,
}: {
  label: string;
  width: number;
  dash?: Dash;
  path?: string;
  /** The part that is not a line. */
  filled?: string | undefined;
  mirrored?: boolean;
  pressed: boolean;
  onClick: () => void;
}) {
  return (
    <Option label={label} pressed={pressed} onClick={onClick}>
      <svg aria-hidden="true" viewBox="0 0 32 16">
        <g transform={mirrored ? 'matrix(-1 0 0 1 32 0)' : undefined}>
          <path
            d={path}
            fill="none"
            stroke="currentColor"
            strokeWidth={width}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={dashPattern(dash, width).join(' ')}
          />
          {filled && <path d={filled} fill="currentColor" />}
        </g>
      </svg>
    </Option>
  );
}

function Option({
  label,
  pressed,
  onClick,
  children,
}: {
  label: string;
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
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
      {children}
    </button>
  );
}

function Panel({
  onFocusLost,
  children,
}: Pick<StylePanelProps, 'onFocusLost'> & { children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  // This runs before the browser removes it, while the focus is still there.
  useLayoutEffect(() => {
    const panel = ref.current;
    return () => {
      if (panel?.contains(document.activeElement)) onFocusLost();
    };
  }, [onFocusLost]);
  return (
    <section ref={ref} className={styles.panel} aria-label="Style">
      {children}
    </section>
  );
}

interface CurrentStyle {
  readonly tools: readonly ShapeTool[];
  /** What there is to choose. */
  readonly keys: ReadonlySet<StyleKey>;
  /** Without what is not the same in all of the selection. */
  readonly style: Partial<ElementStyle>;
}

function useCurrentStyle(engine: CanvasEngine): CurrentStyle | null {
  const { arrangeable, readOnly, selection, styles, tool } = useStore(engine.store);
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
  if (isShapeTool(tool))
    return { tools: [tool], keys: new Set(styleKeys(tool)), style: toolStyle(tool, styles) };
  // The eraser and the laser make nothing, and a frame looks as the board says.
  if (tool !== 'select') return null;
  // Nothing that is chosen here would change a locked element.
  if (arrangeable.unlocked === 0) return null;
  const tools = new Set<ShapeTool>();
  const values = new Map<StyleKey, unknown>();
  for (const id of selection) {
    const element = engine.savedElements.get(id);
    // A frame has nothing to choose.
    if (!element || element.locked || isFrame(element)) continue;
    tools.add(toolOf(element));
    for (const [key, value] of Object.entries(styleOf(element)) as [StyleKey, unknown][])
      values.set(key, values.has(key) && values.get(key) !== value ? undefined : value);
  }
  if (tools.size === 0) return null;
  return {
    tools: [...tools],
    keys: new Set(values.keys()),
    style: Object.fromEntries(values),
  };
}
