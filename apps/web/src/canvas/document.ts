import {
  type BoardSettings,
  boardSettingsSchema,
  type CanvasElement,
  ELEMENTS_MAP,
  elementSchema,
  SETTINGS_MAP,
} from '@canvasly/shared';
import * as Y from 'yjs';

export interface DocumentChange {
  readonly changed: readonly CanvasElement[];
  readonly removed: readonly string[];
}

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
   * Some settings change elements too, and that is the same step to undo. One that is `undefined` goes
   * back to missing.
   */
  changeSettings(settings: Partial<BoardSettings>, changed: Iterable<CanvasElement> = []): void {
    this.#doc.transact(() => {
      for (const element of changed) this.#write(element);
      this.#writeSettings(settings);
    }, LOCAL);
  }

  undo(): void {
    this.#history.undo();
    // Steps that others made impossible, such as moving what they deleted, go without an event.
    this.#notify({ changed: [], removed: [] });
  }

  redo(): void {
    this.#history.redo();
    this.#notify({ changed: [], removed: [] });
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

  #write(element: CanvasElement): void {
    const existing = this.#map.get(element.id);
    if (!(existing instanceof Y.Map)) {
      this.#map.set(element.id, new Y.Map(Object.entries(element)));
      return;
    }
    const before = this.#elements.get(element.id);
    for (const [key, value] of Object.entries(element)) {
      if (!isSame(before?.[key as keyof CanvasElement], value)) existing.set(key, value);
    }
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
      const element = value instanceof Y.Map ? toElement(id, value, trusted) : null;
      if (element) {
        this.#elements.set(id, element);
        changed.push(element);
      } else if (this.#elements.delete(id)) {
        removed.push(id);
      }
    }
    return { changed, removed };
  }

  #notify(change: DocumentChange): void {
    for (const listener of this.#listeners) listener(change);
  }
}

/** What this user just did is typed and does not need the schema, which is slow for big gestures. */
function toElement(id: string, map: Y.Map<unknown>, trusted: boolean): CanvasElement | null {
  const value: unknown = map.toJSON();
  if (trusted) return value as CanvasElement;
  const { success, data } = elementSchema.safeParse(value);
  return success && data.id === id ? data : null;
}

/** Properties are plain JSON: numbers, strings, points and lists of points. */
export function isSame(a: unknown, b: unknown): boolean {
  return Object.is(a, b) || (typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));
}
