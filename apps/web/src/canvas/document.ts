import type { CanvasElement } from '@canvasly/shared';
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
  readonly #doc = new Y.Doc();
  readonly #map = this.#doc.getMap<Y.Map<unknown>>('elements');
  readonly #elements = new Map<string, CanvasElement>();
  readonly #listeners = new Set<(change: DocumentChange) => void>();
  // No merging by time: one transaction is one gesture, and one gesture is one step.
  readonly #history = new Y.UndoManager(this.#map, {
    trackedOrigins: new Set([LOCAL]),
    captureTimeout: 0,
  });

  /** `initial` is the starting point, so undo does not go past it. */
  constructor(initial: Iterable<CanvasElement> = []) {
    this.#map.observeDeep((events) => this.#onChange(events));
    this.#doc.transact(() => {
      for (const element of initial) this.#write(element);
    });
    // Yjs updates the undo steps after it reports the change, so report again.
    for (const event of ['stack-item-added', 'stack-item-popped'] as const)
      this.#history.on(event, () => this.#notify({ changed: [], removed: [] }));
  }

  get elements(): ReadonlyMap<string, CanvasElement> {
    return this.#elements;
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

  undo(): void {
    this.#history.undo();
  }

  redo(): void {
    this.#history.redo();
  }

  subscribe(listener: (change: DocumentChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #write(element: CanvasElement): void {
    const existing = this.#map.get(element.id);
    if (!existing) {
      this.#map.set(element.id, new Y.Map(Object.entries(element)));
      return;
    }
    const before = this.#elements.get(element.id);
    for (const [key, value] of Object.entries(element)) {
      if (!isSame(before?.[key as keyof CanvasElement], value)) existing.set(key, value);
    }
  }

  // biome-ignore lint/suspicious/noExplicitAny: Yjs types its deep events this way.
  #onChange(events: Y.YEvent<any>[]): void {
    const ids = new Set<string>();
    for (const event of events) {
      if (event.target === this.#map) for (const id of event.changes.keys.keys()) ids.add(id);
      else ids.add(String(event.path[0]));
    }
    const changed: CanvasElement[] = [];
    const removed: string[] = [];
    for (const id of ids) {
      const map = this.#map.get(id);
      if (map) {
        // Only this class writes to the map, and it takes typed elements.
        const element = map.toJSON() as CanvasElement;
        this.#elements.set(id, element);
        changed.push(element);
      } else {
        this.#elements.delete(id);
        removed.push(id);
      }
    }
    this.#notify({ changed, removed });
  }

  #notify(change: DocumentChange): void {
    for (const listener of this.#listeners) listener(change);
  }
}

/** Properties are plain JSON: numbers, strings, points and lists of points. */
function isSame(a: unknown, b: unknown): boolean {
  return Object.is(a, b) || (typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));
}
