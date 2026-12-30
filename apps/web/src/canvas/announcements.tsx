import { useEffect, useState } from 'react';
import type { ArrangeAction } from './arrange.ts';
import { ADD_IN_MIDDLE, canAddInMiddle, shortcutLabel, UNLOCK } from './commands.ts';
import type { DocumentChange } from './document.ts';
import { countElements, describeElement } from './element-labels.ts';
import { shapeBounds } from './elements.ts';
import type { BoardState, CanvasEngine, ChangeCause } from './engine.ts';
import { boardOpened, COPIED_MESSAGE, imageCopied } from './export.ts';
import { unionBounds } from './geometry.ts';
import { TOOL_COMMANDS } from './tool-commands.ts';

/** What others do is told together, at most this often in milliseconds. */
const OTHERS_INTERVAL = 5_000;

/** Tells screen readers what changed on the board, because they cannot see it. */
export function Announcements({ engine }: { engine: CanvasEngine }) {
  const [message, setMessage] = useState('');
  useEffect(() => {
    // The same text again would not be read, so every other time it ends with a space.
    const say = (text: string) => setMessage((last) => (last === text ? `${text}\u00a0` : text));
    return announceChanges(engine, say);
  }, [engine]);
  return (
    <p role="status" className="visually-hidden">
      {message}
    </p>
  );
}

function announceChanges(engine: CanvasEngine, say: (text: string) => void): () => void {
  /** To know what is new, and whose text changed. Moves by someone else are not told. */
  const texts = new Map<string, string>();
  for (const [id, element] of engine.savedElements) texts.set(id, textOf(element));
  const others = new Tally();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const tellOthers = () => {
    timer = undefined;
    const news = others.toString();
    others.clear();
    if (news) say(`${news}, by someone else`);
  };

  const onChange = (change: DocumentChange, cause: ChangeCause) => {
    const tally = cause === 'someoneElse' ? others : new Tally();
    for (const id of change.removed) {
      tally.remove(id);
      texts.delete(id);
    }
    for (const element of change.changed) {
      const [before, text] = [texts.get(element.id), textOf(element)];
      if (before === undefined) tally.add(element.id);
      else if (cause !== 'someoneElse' || before !== text) tally.change(element.id);
      texts.set(element.id, text);
    }
    switch (cause) {
      case 'someoneElse':
        if (!tally.isEmpty) timer ??= setTimeout(tellOthers, OTHERS_INTERVAL);
        break;
      case 'undo':
        say(`Undone: ${tally}`);
        break;
      case 'redo':
        say(`Redone: ${tally}`);
        break;
      case 'move':
        say(describeMove(change));
        break;
      case 'erase':
        say(`${countElements(change.removed.length)} erased`);
        break;
      case 'edit': {
        const [element, ...rest] = change.changed;
        if (change.removed.length > 0) say(`${countElements(change.removed.length)} deleted`);
        else if (element && rest.length === 0 && tally.hasAdded)
          say(`${describeElement(element, engine.savedElements)} added`);
        else if (tally.hasAdded) say(tally.toString());
        break;
      }
      default:
        say(describeArrangement(cause, change.changed.length));
    }
  };

  const unsubscribe = [
    // A browser does not show that it copied something.
    imageCopied.subscribe((copied) => copied && say(COPIED_MESSAGE)),
    engine.onElementsChange(onChange),
    // After the change that it made, which says less when it is only one element.
    boardOpened.subscribe((added) => added !== null && say(`${countElements(added)} added`)),
    engine.store.subscribe((state, before) => {
      if (state.tool !== before.tool && state.tool !== 'select') say(describeTool(state));
      if (state.lockedTries !== before.lockedTries)
        say(`Locked. ${shortcutLabel(UNLOCK)} unlocks it`);
    }),
  ];
  return () => {
    clearTimeout(timer);
    for (const stop of unsubscribe) stop();
  };
}

/** Counts each element once, however many times it changed. */
class Tally {
  readonly #added = new Set<string>();
  readonly #changed = new Set<string>();
  readonly #removed = new Set<string>();

  get hasAdded(): boolean {
    return this.#added.size > 0;
  }

  get isEmpty(): boolean {
    return this.#added.size + this.#changed.size + this.#removed.size === 0;
  }

  add(id: string): void {
    // Undoing a deletion brings back the same element, which is then only a change.
    if (this.#removed.delete(id)) this.#changed.add(id);
    else this.#added.add(id);
  }

  change(id: string): void {
    if (!this.#added.has(id)) this.#changed.add(id);
  }

  remove(id: string): void {
    this.#changed.delete(id);
    if (!this.#added.delete(id)) this.#removed.add(id);
  }

  clear(): void {
    for (const ids of [this.#added, this.#changed, this.#removed]) ids.clear();
  }

  toString(): string {
    return [
      [this.#added.size, 'added'] as const,
      [this.#changed.size, 'changed'] as const,
      [this.#removed.size, 'deleted'] as const,
    ]
      .filter(([count]) => count > 0)
      .map(([count, verb]) => `${countElements(count)} ${verb}`)
      .join(', ');
  }
}

function textOf(element: DocumentChange['changed'][number]): string {
  return 'text' in element ? element.text : '';
}

function describeMove({ changed }: DocumentChange): string {
  const bounds = unionBounds(changed.map(shapeBounds));
  if (!bounds) return '';
  const what = changed.length === 1 ? 'Moved' : `${countElements(changed.length)} moved`;
  return `${what} to ${Math.round(bounds.minX)} across, ${Math.round(bounds.minY)} down`;
}

function describeArrangement(action: ArrangeAction, count: number): string {
  if (count === 0) return 'Already in place';
  const several = count > 1 ? ` ${countElements(count)}` : '';
  switch (action) {
    case 'front':
      return `Brought${several} to front`;
    case 'back':
      return `Sent${several} to back`;
    case 'group':
      return `Grouped${several}`;
    case 'ungroup':
      return `Ungrouped${several}`;
    case 'lock':
      return `Locked${several}`;
    case 'unlock':
      return `Unlocked${several}`;
    case 'spaceAcross':
      return 'Spaced evenly across';
    case 'spaceDown':
      return 'Spaced evenly down';
    default:
      return `Aligned ${action}`;
  }
}

function describeTool(state: BoardState): string {
  const label = TOOL_COMMANDS.find(({ tool }) => tool === state.tool)?.label ?? '';
  if (state.tool === 'eraser') return `${label}: drag over what to erase, or press Delete`;
  return canAddInMiddle(state)
    ? `${label}: press Enter to ${ADD_IN_MIDDLE.label.toLowerCase()}`
    : `${label}: only works with a pointer`;
}
