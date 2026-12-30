import { type AwarenessState, awarenessStateSchema, type User } from '@canvasly/shared';
import type { Awareness } from 'y-protocols/awareness';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { Point } from '../canvas/geometry.ts';
import { personColor } from './colors.ts';

export interface Person {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly isSelf: boolean;
}

export type Peer = AwarenessState;

interface PublishedState extends Pick<Peer, 'cursor' | 'view'> {
  readonly laser: readonly Point[];
}

/** Who is on the board. The list only changes when someone comes or goes, not when they move. */
export class Presence {
  readonly people: StoreApi<readonly Person[]>;
  readonly #awareness: Awareness;
  readonly #self: Person;
  /** Everyone else by connection, the last one to do something at the end. */
  readonly #peers = new Map<number, Peer>();
  readonly #listeners = new Set<() => void>();

  constructor(awareness: Awareness, user: Pick<User, 'id' | 'name'>) {
    this.#awareness = awareness;
    this.#self = { ...toPerson(user), isSelf: true };
    this.people = createStore<readonly Person[]>(() => [this.#self]);
    // Awareness starts with an empty state, which is not a valid one.
    awareness.setLocalState(null);
    awareness.on('change', this.#onChange);
  }

  destroy(): void {
    this.#awareness.off('change', this.#onChange);
  }

  /** The other connections. One person can have several. */
  get peers(): ReadonlyMap<number, Peer> {
    return this.#peers;
  }

  /** What this person is looking at, in the tab they used last. */
  viewOf(userId: string): Peer['view'] | null {
    return [...this.#peers.values()].findLast(({ user }) => user.id === userId)?.view ?? null;
  }

  /** Runs on every move of anyone else. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Everything at once, because it replaces what was there. Only `Following` calls it. */
  publish({ cursor, view, laser }: PublishedState): void {
    const { id, name } = this.#self;
    this.#awareness.setLocalState({
      user: { id, name },
      cursor,
      view,
      ...(laser.length > 0 && { laser: [...laser] }),
    } satisfies AwarenessState);
  }

  readonly #onChange = (changes: Record<'added' | 'updated' | 'removed', number[]>): void => {
    const ids = [...changes.added, ...changes.updated, ...changes.removed].filter(
      (id) => id !== this.#awareness.clientID,
    );
    if (ids.length === 0) return;
    for (const id of ids) {
      this.#peers.delete(id);
      const { data } = awarenessStateSchema.safeParse(this.#awareness.getStates().get(id));
      if (data) this.#peers.set(id, data);
    }
    this.#updatePeople();
    for (const listener of this.#listeners) listener();
  };

  #updatePeople(): void {
    const others = new Map<string, Person>();
    for (const { user } of this.#peers.values())
      if (user.id !== this.#self.id) others.set(user.id, toPerson(user));
    const people = [
      this.#self,
      ...[...others.values()].sort(
        (a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1),
      ),
    ];
    const current = this.people.getState();
    const same =
      people.length === current.length &&
      people.every(({ id, name }, i) => id === current[i]?.id && name === current[i].name);
    if (!same) this.people.setState(people, true);
  }
}

function toPerson({ id, name }: Peer['user']): Person {
  return { id, name, color: personColor(id), isSelf: false };
}
