import type { CanvasElement } from '@canvasly/shared';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { visibleBounds } from './camera.ts';
import { shapeBounds } from './elements.ts';
import type { CanvasEngine } from './engine.ts';
import { containsBounds } from './geometry.ts';
import { readingOrder } from './reading-order.ts';

/** How many times someone asked to find text. The command only has the engine, so it says it here. */
export const searchRequests = createStore<number>(() => 0);

export const requestSearch = (): void => searchRequests.setState((count) => count + 1, true);

/** While others change the board, the results follow at most this often, in milliseconds. */
export const FOLLOW_INTERVAL = 250;

/** How much of the text is around what was found, when a screen reader hears it. */
const BEFORE = 40;
const AFTER = 80;

/** Without case, accents and line breaks, which make no difference to what someone looks for. */
export function foldText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/** The part of a text around the first match, because code can be thousands of characters. */
export function excerptOf(text: string, query: string): string {
  const characters = [...text.trim().replace(/\s+/g, ' ')];
  const folded = characters.map(foldText);
  const found = folded.join('').indexOf(foldText(query));
  let first = 0;
  for (let length = 0; first < characters.length && length < found; first++)
    length += folded[first]?.length ?? 0;
  const start = Math.max(first - BEFORE, 0);
  const end = first + [...query].length + AFTER;
  const excerpt = characters.slice(start, end).join('');
  return `${start > 0 ? '…' : ''}${excerpt}${end < characters.length ? '…' : ''}`;
}

export interface SearchState {
  /** The elements that have the text, in the order of the list of elements. */
  readonly results: readonly string[];
  readonly current: string | null;
  /** Counts what the person asked for, so the same answer can be said again. */
  readonly turn: number;
}

/** What someone is looking for on a board, and which of the matches they are on. */
export class TextSearch {
  readonly store: StoreApi<SearchState>;
  readonly #engine: CanvasEngine;
  readonly #unsubscribe: () => void;
  /** Elements are never changed in place, so their folded text is only made once. */
  readonly #folded = new WeakMap<CanvasElement, string>();
  #query = '';
  /** Of all the elements, or `null` after a change. */
  #order: readonly string[] | null = null;
  /** The order that the results came from, to know what comes after one that is gone. */
  #lastOrder: readonly string[] = [];
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(engine: CanvasEngine) {
    this.#engine = engine;
    this.store = createStore<SearchState>(() => ({ results: [], current: null, turn: 0 }));
    this.#unsubscribe = engine.onElementsChange((_, cause) => {
      this.#order = null;
      // Someone else's drag arrives many times per second.
      if (cause === 'someoneElse')
        this.#timer ??= setTimeout(() => this.#follow(), FOLLOW_INTERVAL);
      else this.#follow();
    });
  }

  destroy(): void {
    clearTimeout(this.#timer);
    this.#unsubscribe();
    this.#engine.focusElement(null);
  }

  find(query: string): void {
    this.#query = query;
    this.#refresh();
    this.#ask(this.store.getState().current);
  }

  /** To the next match, or the previous one with -1, around the end. */
  go(step: 1 | -1): void {
    if (this.#timer !== undefined) this.#refresh();
    const { results, current } = this.store.getState();
    const index = current === null ? 0 : results.indexOf(current) + step;
    this.#ask(results.at(index % results.length) ?? null);
  }

  /** Outlines the current match again, after something else had the outline. */
  outline(): void {
    this.#engine.focusElement(this.store.getState().current);
  }

  #ask(current: string | null): void {
    this.store.setState(({ turn }) => ({ current, turn: turn + 1 }));
    this.#show();
  }

  #follow(): void {
    const before = this.store.getState().current;
    this.#refresh();
    if (this.store.getState().current !== before) this.#show();
  }

  /** The board only moves when the element is not all in view. */
  #show(): void {
    const { current } = this.store.getState();
    const element = current === null ? undefined : this.#engine.elementOnScreen(current);
    if (!element) {
      this.#engine.focusElement(null);
      return;
    }
    const { camera, size } = this.#engine.store.getState();
    if (containsBounds(visibleBounds(camera, size), shapeBounds(element)))
      this.#engine.focusElement(element.id);
    else this.#engine.goToElement(element.id);
  }

  #refresh(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const { current } = this.store.getState();
    const previous = this.#lastOrder;
    const results = this.#matches();
    const found = new Set(results);
    let next = current;
    if (next === null || !found.has(next)) {
      // The next one in the order takes its place, around the end.
      const after = next === null ? [] : previous.slice(previous.indexOf(next) + 1);
      next = after.find((id) => found.has(id)) ?? results[0] ?? null;
    }
    this.store.setState({ results, current: next });
  }

  #matches(): string[] {
    if (this.#query.trim() === '') return [];
    const query = foldText(this.#query);
    const elements = this.#engine.savedElements;
    this.#order ??= readingOrder(
      [...elements.keys()].flatMap((id) => this.#engine.elementOnScreen(id) ?? []),
    );
    this.#lastOrder = this.#order;
    return this.#order.filter((id) => {
      const element = elements.get(id);
      return element !== undefined && this.#foldedText(element).includes(query);
    });
  }

  #foldedText(element: CanvasElement): string {
    let folded = this.#folded.get(element);
    if (folded === undefined) {
      folded = 'text' in element ? foldText(element.text) : '';
      this.#folded.set(element, folded);
    }
    return folded;
  }
}
