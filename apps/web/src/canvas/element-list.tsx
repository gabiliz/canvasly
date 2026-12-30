import { type KeyboardEvent, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { useStore } from 'zustand';
import styles from './canvas-view.module.css';
import { isMac, nudgeOf } from './commands.ts';
import { type Destination, ElementNavigator } from './element-navigator.ts';
import type { CanvasEngine } from './engine.ts';

interface ElementListProps {
  engine: CanvasEngine;
  ref: RefObject<HTMLDivElement | null>;
}

const DESTINATIONS: Readonly<Record<string, Destination>> = {
  ArrowDown: 'next',
  ArrowUp: 'previous',
  PageDown: 'pageDown',
  PageUp: 'pageUp',
  Home: 'first',
  End: 'last',
};

/** The elements of the board for screen readers, which only see one image in a canvas. */
export function ElementList({ engine, ref }: ElementListProps) {
  const [navigator, setNavigator] = useState<ElementNavigator | null>(null);
  useEffect(() => {
    const created = new ElementNavigator(engine);
    setNavigator(created);
    return () => {
      created.destroy();
      setNavigator(null);
    };
  }, [engine]);
  return navigator && <Listbox ref={ref} engine={engine} navigator={navigator} />;
}

/**
 * A listbox, because elements are things to choose one or several of, and screen readers then pass
 * the arrow keys on to the page. The focus stays on the list and `aria-activedescendant` points at
 * the option: only some options exist, and anyone can delete the current one, which would take a
 * roving focus with it.
 *
 * Arrow keys have to go through the options, so moving an element takes Alt as well.
 */
function Listbox({ engine, navigator, ref }: ElementListProps & { navigator: ElementNavigator }) {
  const { options, total, active, focused } = useStore(navigator.store);
  const readOnly = useStore(engine.store, (state) => state.readOnly);
  const id = useId();
  /** The key that is moving something. Without Alt, its repeats would start to change option. */
  const movingKey = useRef<string | null>(null);
  const returnFocus = useReturnFocus(engine, navigator, ref);
  // Ids come from other people, and one with a space would be two in `aria-activedescendant`.
  const optionId = (element: string) => `${id}${encodeURIComponent(element)}`;

  const onKeyDown = (event: KeyboardEvent) => {
    const { key, altKey, shiftKey } = event;
    const mod = event.ctrlKey || event.metaKey;
    const nudge = nudgeOf(event);
    const destination = DESTINATIONS[key];
    if (altKey && nudge) {
      movingKey.current = key;
      navigator.selectActiveIfNone();
      engine.nudge(nudge);
    } else if (altKey) {
      return;
    } else if (destination) {
      if (!event.repeat || movingKey.current !== key)
        navigator.go(destination, shiftKey ? 'extend' : mod ? 'keep' : 'replace');
    } else if (key === ' ') {
      if (!event.repeat) navigator.toggle();
    } else {
      // The rest are shortcuts of the board, which edit what is selected.
      if (key !== 'Enter' || engine.store.getState().tool !== 'select') return;
      navigator.selectActiveIfNone();
      if (event.repeat || !navigator.editInGroup()) return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <>
      <div
        ref={ref}
        role="listbox"
        tabIndex={0}
        aria-label="Board elements"
        aria-multiselectable="true"
        aria-describedby={`${id}help`}
        aria-activedescendant={focused && active !== null ? optionId(active) : undefined}
        className={`visually-hidden ${styles.list}`}
        onKeyDown={onKeyDown}
        onKeyUp={(event) => {
          if (event.key === movingKey.current) movingKey.current = null;
        }}
        onFocus={() => {
          // The text editor is about to open and take the focus.
          if (engine.store.getState().editing) returnFocus.current = true;
          else navigator.focus();
        }}
        onBlur={() => {
          movingKey.current = null;
          navigator.blur();
        }}
      >
        {options.map(({ id: element, label, selected, position }) => (
          // biome-ignore lint/a11y/useFocusableInteractive: the list has the focus.
          // biome-ignore lint/a11y/useKeyWithClickEvents: the list has the keys. Screen readers click.
          <div
            key={element}
            id={optionId(element)}
            role="option"
            aria-selected={selected}
            aria-posinset={position}
            aria-setsize={total}
            onClick={() => navigator.goTo(element, 'replace')}
          >
            {label}
          </div>
        ))}
      </div>
      <p
        id={`${id}help`}
        className={focused ? `${styles.controls} ${styles.help}` : 'visually-hidden'}
      >
        {helpFor({ readOnly, isEmpty: total === 0 })}
      </p>
    </>
  );
}

/** After Escape in the text of an element, back to the list if that is where the person was. */
function useReturnFocus(
  engine: CanvasEngine,
  navigator: ElementNavigator,
  list: RefObject<HTMLDivElement | null>,
): RefObject<boolean> {
  const returnFocus = useRef(false);
  useEffect(() => {
    const unsubscribe = engine.store.subscribe(({ editing }, before) => {
      if (editing && !before.editing) returnFocus.current = navigator.store.getState().focused;
      // Someone else deleted it, and the focus would go away with the editor.
      const isGone = before.editing && !editing && !engine.savedElements.has(before.editing.id);
      if (isGone && returnFocus.current) list.current?.focus({ preventScroll: true });
    });
    // After the editor's own handler. A click elsewhere also ends the text, and keeps its focus.
    const onKeyDown = ({ key, target }: globalThis.KeyboardEvent) => {
      const hasEnded = target instanceof HTMLTextAreaElement && !engine.store.getState().editing;
      if (key !== 'Escape' || !hasEnded || !returnFocus.current) return;
      list.current?.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      unsubscribe();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [engine, navigator, list]);
  return returnFocus;
}

function helpFor({ readOnly, isEmpty }: { readOnly: boolean; isEmpty: boolean }): string {
  if (isEmpty)
    return readOnly
      ? 'This board is empty.'
      : 'This board is empty. Choose a tool, then press Enter to add something.';
  const alt = isMac ? 'Option' : 'Alt';
  const mod = isMac ? '⌘' : 'Ctrl';
  const select = `Arrow keys: go through. Shift: select several. ${mod} and arrow keys: go without selecting, then Space alone to add or remove.`;
  return readOnly
    ? select
    : `${select} ${alt} and arrow keys: move, with Shift for more. Enter: edit text.`;
}
