import { createStore, type StoreApi } from 'zustand/vanilla';
import { describeElement } from './element-labels.ts';
import type { CanvasEngine } from './engine.ts';
import { readingOrder } from './reading-order.ts';

/** How many options there are before and after the active one. Also what Page Up and Down skip. */
export const REACH = 10;
/** While nobody is in the list, a drag or a busy board updates it this often, in milliseconds. */
const UPDATE_INTERVAL = 250;

export interface ElementOption {
  readonly id: string;
  readonly label: string;
  readonly selected: boolean;
  /** From 1, among all the elements. */
  readonly position: number;
}

export interface NavigatorState {
  /** Only the ones around the active one, so the size of the board does not matter. */
  readonly options: readonly ElementOption[];
  readonly total: number;
  readonly active: string | null;
  readonly focused: boolean;
}

export type Destination = 'next' | 'previous' | 'pageDown' | 'pageUp' | 'first' | 'last';

/** `extend` selects everything on the way, and `keep` leaves the selection alone. */
export type SelectionChange = 'replace' | 'extend' | 'keep';

/**
 * Where the keyboard is in the list of elements. The order comes from the positions, and moving an
 * element does not change it while someone is in the list: the next one stays the next one.
 */
export class ElementNavigator {
  readonly store: StoreApi<NavigatorState>;
  readonly #engine: CanvasEngine;
  readonly #unsubscribe: readonly (() => void)[];
  #order: readonly string[] = [];
  #index: ReadonlyMap<string, number> = new Map();
  #isOrderOld = true;
  #active: string | null = null;
  /** Where a selection with Shift started. */
  #anchor: string | null = null;
  #focused = false;
  /** The selection changed somewhere else, such as a paste, so the active option goes there. */
  #followsSelection = false;
  #selecting = false;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(engine: CanvasEngine) {
    this.#engine = engine;
    this.store = createStore<NavigatorState>(() => ({
      options: [],
      total: 0,
      active: null,
      focused: false,
    }));
    this.#unsubscribe = [
      engine.onElementsChange(({ changed, removed }, cause) => {
        if (removed.length > 0 || changed.some(({ id }) => !this.#index.has(id)))
          this.#isOrderOld = true;
        // Someone else's drag arrives many times per second.
        if (cause === 'someoneElse') this.#refreshSoon();
        else this.#update();
      }),
      engine.store.subscribe((state, before) => {
        if (state.selection === before.selection) return;
        if (!this.#selecting) this.#followsSelection = true;
        this.#update();
      }),
    ];
    this.#refresh();
  }

  destroy(): void {
    clearTimeout(this.#timer);
    for (const unsubscribe of this.#unsubscribe) unsubscribe();
    if (this.#focused) this.#engine.focusElement(null);
  }

  /** Does not move the camera, because people also pass by with Tab. */
  focus(): void {
    this.#isOrderOld = true;
    this.#followsSelection = true;
    this.#refresh();
    if (!this.#isSelectedOrInView()) this.#active = this.#firstInView();
    this.#focused = true;
    this.#refresh();
    this.#anchor = this.#active;
    this.#engine.focusElement(this.#active);
  }

  blur(): void {
    this.#focused = false;
    this.#engine.focusElement(null);
    this.#refresh();
  }

  go(destination: Destination, change: SelectionChange): void {
    this.#refresh();
    const last = this.#order.length - 1;
    const current = this.#position();
    const target = {
      next: current + 1,
      previous: current - 1,
      pageDown: current + REACH,
      pageUp: current - REACH,
      first: 0,
      last,
    }[destination];
    this.goTo(this.#order[Math.min(Math.max(target, 0), last)] ?? null, change);
  }

  goTo(id: string | null, change: SelectionChange): void {
    if (id === null) return;
    const hasAnchor = this.#anchor !== null && this.#index.has(this.#anchor);
    const from = this.#position(hasAnchor ? this.#anchor : this.#active);
    this.#active = id;
    if (change !== 'extend') this.#anchor = id;
    if (change === 'replace') this.#select([id]);
    if (change === 'extend') {
      const to = this.#position();
      this.#select(this.#order.slice(Math.min(from, to), Math.max(from, to) + 1));
    }
    this.#refresh();
    if (this.#focused) this.#engine.goToElement(id);
  }

  /** Adds the active element to the selection, or takes it out. */
  toggle(): void {
    if (this.#active === null) return;
    this.#anchor = this.#active;
    this.#selecting = true;
    this.#engine.toggleSelected(this.#active);
    this.#selecting = false;
  }

  /**
   * Opens the text of the active element when its whole group is selected, because then the board
   * does not know which one is meant. Returns whether it did.
   */
  editInGroup(): boolean {
    if (this.#active === null) return false;
    const { selection } = this.#engine.store.getState();
    const group = [...this.#engine.groupOf(this.#active)];
    if (group.length < 2 || group.length !== selection.size) return false;
    if (!group.every((id) => selection.has(id))) return false;
    this.#engine.editElement(this.#active);
    return this.#engine.store.getState().editing !== null;
  }

  /** For keys that change elements, on someone who just arrived and has nothing selected. */
  selectActiveIfNone(): void {
    if (this.#active !== null && this.#engine.store.getState().selection.size === 0)
      this.#select([this.#active]);
  }

  #select(ids: Iterable<string>): void {
    this.#selecting = true;
    this.#engine.select(ids);
    this.#selecting = false;
  }

  #position(id = this.#active): number {
    return (id !== null && this.#index.get(id)) || 0;
  }

  #update(): void {
    if (this.#focused) this.#refresh();
    else this.#refreshSoon();
  }

  #refreshSoon(): void {
    this.#timer ??= setTimeout(() => this.#refresh(), UPDATE_INTERVAL);
  }

  #refresh(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const elements = this.#engine.savedElements;
    const { selection } = this.#engine.store.getState();
    const before = this.#active;
    if (before === null || !elements.has(before)) this.#active = this.#closest();
    if (this.#isOrderOld) this.#sort();
    this.#active ??= this.#firstInView();
    if (this.#followsSelection && selection.size > 0 && !selection.has(this.#active ?? '')) {
      this.#active = [...selection].at(-1) ?? null;
      this.#anchor = this.#active;
    }
    this.#followsSelection = false;

    const start = Math.max(this.#position() - REACH, 0);
    const options = this.#order.slice(start, this.#position() + REACH + 1).flatMap((id, offset) => {
      const element = elements.get(id);
      return element
        ? {
            id,
            label: `${describeElement(element, elements)}${element.locked ? ', locked' : ''}`,
            selected: selection.has(id),
            position: start + offset + 1,
          }
        : [];
    });
    this.store.setState({
      options,
      total: this.#order.length,
      active: this.#active,
      focused: this.#focused,
    });
    if (!this.#focused || this.#active === before) return;
    if (this.#active === null) this.#engine.focusElement(null);
    else this.#engine.goToElement(this.#active);
  }

  #sort(): void {
    const elements = this.#engine.savedElements;
    this.#order = readingOrder(
      [...elements.keys()].flatMap((id) => this.#engine.elementOnScreen(id) ?? []),
    );
    this.#index = new Map(this.#order.map((id, index) => [id, index]));
    this.#isOrderOld = false;
  }

  /** After the active element is deleted: the next one that is left, or else the previous one. */
  #closest(): string | null {
    const elements = this.#engine.savedElements;
    const position = this.#position();
    const isLeft = (id: string) => elements.has(id);
    return (
      this.#order.slice(position).find(isLeft) ??
      this.#order.slice(0, position).findLast(isLeft) ??
      null
    );
  }

  #isSelectedOrInView(): boolean {
    return (
      this.#active !== null &&
      (this.#engine.store.getState().selection.has(this.#active) ||
        this.#engine.elementsInView.some(({ id }) => id === this.#active))
    );
  }

  #firstInView(): string | null {
    const visible = new Set(this.#engine.elementsInView.map(({ id }) => id));
    return this.#order.find((id) => visible.has(id)) ?? this.#order[0] ?? null;
  }
}
