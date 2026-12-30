import type { CanvasElement } from '@canvasly/shared';
import { Button } from '@gabiliz/forge-react/button';
import { type KeyboardEvent, type RefObject, useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { canAddInMiddle } from './commands.ts';
import { describeElement } from './element-labels.ts';
import { textOf } from './elements.ts';
import type { CanvasEngine } from './engine.ts';
import { excerptOf, searchRequests, TextSearch } from './find-text.ts';
import styles from './search.module.css';

/** How many frames to wait for the command palette to close and give the focus back. */
const MAX_FRAMES = 30;

interface SearchProps {
  engine: CanvasEngine;
  /** What had the focus when the command palette last opened. */
  beforePalette: RefObject<Element | null>;
}

/** The bar that finds text on the board. It is not a dialog, so the board stays usable. */
export function Search({ engine, beforePalette }: SearchProps) {
  /** Which request opened it, or `null` while it is closed. */
  const [request, setRequest] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const returnTo = useRef<Element | null>(null);

  useEffect(() => {
    let frame = 0;
    const unsubscribe = searchRequests.subscribe((count) => {
      let frames = 0;
      const open = () => {
        const active = document.activeElement;
        // The command palette closes after the command, and would take the focus back.
        if (active?.closest('[role="dialog"]') && frames++ < MAX_FRAMES) {
          frame = requestAnimationFrame(open);
          return;
        }
        setRequest(count);
      };
      cancelAnimationFrame(frame);
      const active = document.activeElement;
      // A button of the bar is not a place to go back to.
      if (!active?.closest('search'))
        returnTo.current = active?.closest('[role="dialog"]') ? beforePalette.current : active;
      open();
    });
    return () => {
      cancelAnimationFrame(frame);
      unsubscribe();
    };
  }, [beforePalette]);

  useEffect(() => {
    if (request === null) return;
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, [request]);

  if (request === null) return null;

  const close = () => {
    setRequest(null);
    engine.focusElement(null);
    const target = returnTo.current;
    if (target instanceof HTMLElement && target !== document.body && target.isConnected)
      target.focus({ preventScroll: true });
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  };

  return <SearchBar engine={engine} input={input} onClose={close} />;
}

interface SearchBarProps {
  engine: CanvasEngine;
  input: RefObject<HTMLInputElement | null>;
  onClose: () => void;
}

function SearchBar({ engine, input, onClose }: SearchBarProps) {
  // The hint about adding has the same place, and its button has to stay in reach.
  const hasHint = useStore(engine.store, canAddInMiddle);
  const [search, setSearch] = useState<TextSearch | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    const created = new TextSearch(engine);
    setSearch(created);
    return () => {
      created.destroy();
      setSearch(null);
    };
  }, [engine]);

  // Not in the change handler, because someone can type before the search is there.
  useEffect(() => search?.find(query), [search, query]);

  const onKeyDown = (event: KeyboardEvent) => {
    // These keys are part of typing a character, such as in Japanese.
    if (event.nativeEvent.isComposing) return;
    const isFind =
      (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f';
    if (event.key === 'Escape') onClose();
    else if (event.key === 'Enter' && event.target === input.current)
      search?.go(event.shiftKey ? -1 : 1);
    else if (isFind && event.target === input.current) input.current?.select();
    else return;
    // Escape would also clear the selection of the board.
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: the keys of everything in the bar.
    <search
      className={hasHint ? `${styles.bar} ${styles.belowHint}` : styles.bar}
      onKeyDown={onKeyDown}
      onFocus={() => search?.outline()}
    >
      <input
        ref={input}
        type="text"
        className={styles.field}
        aria-label="Find text"
        placeholder="Find text"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {search && <Results engine={engine} search={search} query={query} />}
      <Button
        variant="ghost"
        size="sm"
        className={styles.button}
        aria-label="Close search"
        onClick={onClose}
      >
        <Icon path="M5 5l10 10M15 5L5 15" />
      </Button>
    </search>
  );
}

interface ResultsProps {
  engine: CanvasEngine;
  search: TextSearch;
  query: string;
}

/** How many were found, and the way between them. */
function Results({ engine, search, query }: ResultsProps) {
  const { results, current, turn } = useStore(search.store);
  const isEmpty = query.trim() === '';
  const position = current === null ? 0 : results.indexOf(current) + 1;
  const count = results.length === 0 ? 'No matches' : `${position} of ${results.length}`;

  const element = current === null ? undefined : engine.savedElements.get(current);
  const text = element && excerptOf(textOf(element), query);
  const found = text
    ? `: ${describeElement({ ...element, text } as CanvasElement, engine.savedElements)}`
    : '';
  // The same text again would not be read, so every other time it ends with a space.
  const message = isEmpty ? '' : `${count}${found}${turn % 2 ? '\u00a0' : ''}`;

  return (
    <>
      <span className={styles.count} aria-hidden="true">
        {isEmpty ? '' : count}
      </span>
      <p role="status" className="visually-hidden">
        {message}
      </p>
      <Button
        variant="ghost"
        size="sm"
        className={styles.button}
        aria-label="Previous match"
        disabled={results.length === 0}
        onClick={() => search.go(-1)}
      >
        <Icon path="M5 12.500l5-5 5 5" />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className={styles.button}
        aria-label="Next match"
        disabled={results.length === 0}
        onClick={() => search.go(1)}
      >
        <Icon path="M5 7.500l5 5 5-5" />
      </Button>
    </>
  );
}

function Icon({ path }: { path: string }) {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}
