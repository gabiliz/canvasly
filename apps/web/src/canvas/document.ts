import {
  type BoardSettings,
  boardSettingsSchema,
  type CanvasElement,
  ELEMENTS_MAP,
  elementSchema,
  SETTINGS_MAP,
} from '@canvasly/shared';
import * as Y from 'yjs';
import { isShape, textOf } from './elements.ts';
import { textSizeOf } from './text.ts';

export interface DocumentChange {
  readonly changed: readonly CanvasElement[];
  readonly removed: readonly string[];
}

/** What one step of the history deleted and added. */
type Step = NonNullable<ReturnType<Y.UndoManager['undo']>>;

/**
 * Properties that only mean something together. Whoever changes one writes the others too, also when
 * they stay the same. Otherwise a part could come from someone else, or go away when they undo.
 */
const COLORS = [
  ['fill', 'lookFill'],
  ['stroke', 'lookStroke'],
] as const;
/** How much text fits in a note, or in a shape that has some, depends on all of these. */
const NOTE_PARTS = [...COLORS, ['width', 'height', 'fontSize']] as const;

/** Marks what this user did. Only these changes can be undone. */
const LOCAL = Symbol('local');

/**
 * The board's elements in a Yjs document. Each element is a map with one entry per property, so two
 * people can change different properties of the same element and keep both changes.
 */
export class BoardDocument {
  readonly #doc: Y.Doc;
  /** Other people write here too, so an entry can be anything. */
  readonly #map: Y.Map<unknown>;
  readonly #settingsMap: Y.Map<unknown>;
  #settings: BoardSettings;
  readonly #elements = new Map<string, CanvasElement>();
  /** The elements with a value that this version does not know, and that it leaves out. */
  readonly #incomplete = new Set<string>();
  readonly #listeners = new Set<(change: DocumentChange) => void>();
  // No merging by time: one transaction is one gesture, and one gesture is one step.
  readonly #history: Y.UndoManager;

  /**
   * `initial` is the starting point, so undo does not go past it. A given `doc` can already have
   * elements, and can keep receiving changes from other people. `settings` is how the board looks at
   * the start, and undo does not go past that either.
   */
  constructor(
    initial: Iterable<CanvasElement> = [],
    doc = new Y.Doc(),
    settings: Partial<BoardSettings> = {},
  ) {
    this.#doc = doc;
    this.#map = doc.getMap(ELEMENTS_MAP);
    this.#settingsMap = doc.getMap(SETTINGS_MAP);
    this.#settings = boardSettingsSchema.parse(this.#settingsMap.toJSON());
    this.#history = new Y.UndoManager([this.#map, this.#settingsMap], {
      trackedOrigins: new Set([LOCAL]),
      captureTimeout: 0,
    });
    this.#read(this.#map.keys(), false);
    this.#map.observeDeep((events, { origin }) => this.#onChange(events, origin === LOCAL));
    this.#settingsMap.observe(() => {
      this.#settings = boardSettingsSchema.parse(this.#settingsMap.toJSON());
      this.#notify({ changed: [], removed: [] });
    });
    this.#doc.transact(() => {
      for (const element of initial) this.#write(element);
      this.#writeSettings(settings);
    });
    // Yjs updates the undo steps after it reports the change, so report again.
    for (const event of ['stack-item-added', 'stack-item-popped'] as const)
      this.#history.on(event, () => this.#notify({ changed: [], removed: [] }));
  }

  get elements(): ReadonlyMap<string, CanvasElement> {
    return this.#elements;
  }

  /** A new object when something in it changes. */
  get settings(): BoardSettings {
    return this.#settings;
  }

  get canUndo(): boolean {
    return this.#history.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.#history.redoStack.length > 0;
  }

  /** Applies everything as one undo step. */
  change(changed: Iterable<CanvasElement>, removed: Iterable<string> = []): void {
    this.#doc.transact(() => {
      for (const element of changed) this.#write(element);
      for (const id of removed) this.#map.delete(id);
    }, LOCAL);
  }

  /**
   * The settings of a board that was just created. It is not a step to undo. A board that already has
   * something in it, also something that this version does not understand, stays as it is.
   */
  startWith(settings: Partial<BoardSettings>): void {
    if (this.#map.size > 0 || this.#settingsMap.size > 0) return;
    this.#doc.transact(() => this.#writeSettings(settings));
  }

  /**
   * Some settings change elements too, and that is the same step to undo. `rewrite` gives the
   * properties of an element that go with the settings, and are written also when they stay the same.
   * A setting that is `undefined` goes back to missing.
   */
  changeSettings(
    settings: Partial<BoardSettings>,
    changed: Iterable<CanvasElement> = [],
    rewrite?: (element: CanvasElement) => readonly string[],
  ): void {
    this.#doc.transact(() => {
      for (const element of changed) this.#write(element, rewrite?.(element));
      this.#writeSettings(settings);
    }, LOCAL);
  }

  undo(): void {
    this.#step('undo');
    // Steps that others made impossible, such as moving what they deleted, go without an event.
    this.#notify({ changed: [], removed: [] });
  }

  redo(): void {
    this.#step('redo');
    this.#notify({ changed: [], removed: [] });
  }

  /**
   * Yjs takes back a value of this user also when it cannot put the one from before in its place,
   * because someone else wrote at the same time. The property would be gone, and the element with it.
   * So what is missing gets its value from before, in the same step. See ADR 0016.
   */
  #step(action: 'undo' | 'redo'): void {
    const history = this.#history;
    const flag = action === 'undo' ? 'undoing' : 'redoing';
    try {
      this.#doc.transact((transaction) => {
        const step = history[action]();
        if (step) this.#fillIn(step, transaction);
        // Yjs reads it when the transaction ends, to know which list the opposite step goes to.
        history[flag] = true;
      }, history);
    } finally {
      history[flag] = false;
    }
  }

  /** What someone else wrote later is there, so it is not missing and stays. */
  #fillIn({ deletions, insertions }: Step, transaction: Y.Transaction): void {
    Y.iterateDeletedStructs(transaction, deletions, (item) => {
      if (!(item instanceof Y.Item) || item.parentSub === null) return;
      // Elements are maps, and Yjs can bring those back. A value that came and went does not count.
      if (item.content instanceof Y.ContentType || Y.isDeleted(insertions, item.id)) return;
      const parent = item.parent as Y.Map<unknown>;
      // An element that was deleted comes back as another map with the same id.
      const map =
        parent === this.#settingsMap ? parent : this.#map.get(parent._item?.parentSub ?? '');
      if (map instanceof Y.Map && !map.has(item.parentSub))
        map.set(item.parentSub, item.content.getContent().at(-1));
    });
  }

  subscribe(listener: (change: DocumentChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #writeSettings(settings: Partial<BoardSettings>): void {
    for (const [key, value] of Object.entries(settings)) {
      if (value === undefined) this.#settingsMap.delete(key);
      else this.#settingsMap.set(key, value);
    }
  }

  #write(element: CanvasElement, rewrite: readonly string[] = []): void {
    const existing = this.#map.get(element.id);
    if (!(existing instanceof Y.Map)) {
      const values = Object.entries(element).filter(([, value]) => value !== undefined);
      this.#map.set(element.id, new Y.Map(values));
      return;
    }
    const before = this.#elements.get(element.id);
    const holdsText = element.type === 'sticky' || (isShape(element) && textOf(element) !== '');
    const values: Record<string, unknown> = holdsText
      ? { ...element, fontSize: textSizeOf(element) }
      : { ...element };
    const keys = new Set(rewrite);
    for (const [key, value] of Object.entries(element))
      if (!isSame(before?.[key as keyof CanvasElement], value)) keys.add(key);
    for (const parts of holdsText ? NOTE_PARTS : COLORS)
      if (parts.some((key) => keys.has(key))) for (const key of parts) keys.add(key);
    for (const key of keys) if (values[key] !== undefined) existing.set(key, values[key]);
  }

  // biome-ignore lint/suspicious/noExplicitAny: Yjs types its deep events this way.
  #onChange(events: Y.YEvent<any>[], trusted: boolean): void {
    const ids = new Set<string>();
    for (const event of events) {
      if (event.target === this.#map) for (const id of event.changes.keys.keys()) ids.add(id);
      else ids.add(String(event.path[0]));
    }
    const change = this.#read(ids, trusted);
    if (change.changed.length > 0 || change.removed.length > 0) this.#notify(change);
  }

  /** What is not a valid element is treated as if it were not there. */
  #read(ids: Iterable<string>, trusted: boolean): DocumentChange {
    const changed: CanvasElement[] = [];
    const removed: string[] = [];
    for (const id of ids) {
      const value = this.#map.get(id);
      const element = value instanceof Y.Map ? this.#toElement(id, value, trusted) : null;
      if (element) {
        this.#elements.set(id, element);
        changed.push(element);
      } else if (this.#elements.delete(id)) {
        removed.push(id);
      }
    }
    return { changed, removed };
  }

  /**
   * What this user just did is typed and does not need the schema, which is slow for big gestures. But
   * the rest of the element comes from the document, and can have what the schema had left out.
   */
  #toElement(id: string, map: Y.Map<unknown>, trusted: boolean): CanvasElement | null {
    const value = map.toJSON();
    if (trusted && !this.#incomplete.has(id)) return value as CanvasElement;
    const { success, data } = elementSchema.safeParse(value);
    if (!success || data.id !== id) return null;
    const isLeftOut = (key: string) =>
      value[key] !== undefined && data[key as keyof CanvasElement] === undefined;
    if (Object.keys(value).some(isLeftOut)) this.#incomplete.add(id);
    else this.#incomplete.delete(id);
    return data;
  }

  #notify(change: DocumentChange): void {
    for (const listener of this.#listeners) listener(change);
  }
}

/** Properties are plain JSON: numbers, strings, points and lists of points. */
export function isSame(a: unknown, b: unknown): boolean {
  return Object.is(a, b) || (typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));
}
