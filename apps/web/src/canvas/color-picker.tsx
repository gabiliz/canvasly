import { type CSSProperties, useEffect, useRef } from 'react';
import type { Swatch } from './palette.ts';
import styles from './style-panel.module.css';

interface ColorPickerProps {
  label: string;
  colors: readonly Swatch[];
  /** `null` when the selected elements have different ones. */
  value: string | null;
  onChange: (value: string) => void;
}

/** Some colors to choose from, and the browser's own picker for any other. */
export function ColorPicker({ label, colors, value, onChange }: ColorPickerProps) {
  const isOther = value !== null && !colors.some((color) => color.value === value);
  return (
    <fieldset className={styles.field}>
      <legend>{label}</legend>
      <div className={styles.swatches}>
        {colors.map((color) => (
          <button
            key={color.value}
            type="button"
            className={styles.swatch}
            data-value={color.value}
            style={swatchStyle(color.value)}
            title={color.label}
            aria-label={color.label}
            aria-pressed={color.value === value}
            onMouseDown={keepFocus}
            onClick={() => onChange(color.value)}
          />
        ))}
        <OtherColor
          label={`Another ${label.toLowerCase()} color`}
          value={isOther ? value : null}
          onChange={onChange}
        />
      </div>
    </fieldset>
  );
}

function OtherColor({
  label,
  value,
  onChange,
}: Pick<ColorPickerProps, 'label' | 'value' | 'onChange'>) {
  const input = useRef<HTMLInputElement>(null);
  // React calls `onChange` for every color on the way, and each would be a step to undo. The event
  // of the browser comes once, when the picker closes.
  useEffect(() => {
    const field = input.current;
    const choose = () => field && onChange(field.value);
    field?.addEventListener('change', choose);
    return () => field?.removeEventListener('change', choose);
  }, [onChange]);
  return (
    <input
      // A field without a value of its own, so that choosing a swatch also resets it.
      key={value}
      ref={input}
      type="color"
      className={styles.swatch}
      data-selected={value !== null}
      title={label}
      aria-label={label}
      defaultValue={value ?? '#ff00ff'}
    />
  );
}

/** For the CSS, which draws the ones that are not a color. */
export function swatchStyle(value: string): CSSProperties {
  return { '--swatch': value } as CSSProperties;
}

/** A click does not move the focus here, so the shortcuts of the board go on working. */
export function keepFocus(event: { preventDefault: () => void }): void {
  event.preventDefault();
}
