import { useEffect, useState } from 'react';
import type { ArrangeAction } from './arrange.ts';
import { ADD_IN_MIDDLE, canAddInMiddle, shortcutLabel, UNLOCK } from './commands.ts';
import type { DocumentChange } from './document.ts';
import { countElements, describeElement, nameWithText } from './element-labels.ts';
import { type FrameElement, isFrame, shapeBounds, textOf } from './elements.ts';
import type { BoardState, CanvasEngine, ChangeCause } from './engine.ts';
import { boardOpened, COPIED_MESSAGE, imageCopied } from './export.ts';
import { frameOf } from './frames.ts';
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
  /** To say the name of one that is gone. */
  const frames = new Map<string, FrameElement>();
  for (const [id, element] of engine.savedElements) {
    texts.set(id, textOf(element));
    if (isFrame(element)) frames.set(id, element);
  }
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
    const [gone] = change.removed;
    const removedFrame = gone && change.removed.length === 1 ? frames.get(gone) : undefined;
    const removed = removedFrame
      ? nameWithText(removedFrame)
      : countElements(change.removed.length);
    const added = change.changed.filter(({ id }) => !texts.has(id));
    const renamed = change.changed.find(
      (element) =>
        isFrame(element) && texts.has(element.id) && texts.get(element.id) !== textOf(element),
    );
    for (const id of change.removed) {
      tally.remove(id);
      texts.delete(id);
      frames.delete(id);
    }
    for (const element of change.changed) {
      const [before, text] = [texts.get(element.id), textOf(element)];
      if (before === undefined) tally.add(element.id);
      else if (cause !== 'someoneElse' || before !== text) tally.change(element.id);
      texts.set(element.id, text);
      if (isFrame(element)) frames.set(element.id, element);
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
        say(describeMove(change, engine));
        break;
      case 'erase':
        say(`${removed} erased`);
        break;
      case 'edit': {
        const [element, ...rest] = added;
        // A new frame also changes the elements that are in it now.
        const isAlone =
          rest.length === 0 && (change.changed.length === 1 || element?.type === 'frame');
        if (change.removed.length > 0) say(`${removed} deleted`);
        else if (element && isAlone) say(`${describeElement(element, engine.savedElements)} added`);
        else if (tally.hasAdded) say(tally.toString());
        else if (renamed) say(`Frame renamed to “${textOf(renamed)}”`);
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

function describeMove({ changed: all }: DocumentChange, { savedElements }: CanvasEngine): string {
  const frames = new Set(all.filter(isFrame).map(({ id }) => id));
  // The content of a frame goes with it, and is not what the person moved.
  const changed = all.filter((element) => {
    if (frames.size === 0) return true;
    // Also the part of a group that reaches out of the frame.
    if (element.groupId && frames.has(element.frameId ?? '')) return false;
    return !frames.has(frameOf(element, (id) => savedElements.get(id))?.id ?? '');
  });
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
