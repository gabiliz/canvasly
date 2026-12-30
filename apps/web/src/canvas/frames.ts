/**
 * Who is in which frame. Each element says the frame that it was put in, and this decides when that
 * counts. So a frame that is gone, or an element that ended up far away, need no cleaning up.
 */
import type { CanvasElement } from '@canvasly/shared';
import { attachedTo } from './bindings.ts';
import { type FrameElement, frameName, hasPoints, isFrame, shapeBounds } from './elements.ts';
import { type Bounds, containsBounds, unionBounds } from './geometry.ts';
import { comparePaintOrder, intersects } from './scene.ts';

type Get = (id: string) => CanvasElement | undefined;

/** What the rules need to know about a board, so that they do not go through all of it. */
export interface Content {
  readonly get: Get;
  /** The elements that say this frame, also when it does not count. */
  withFrameId(id: string): Iterable<string>;
  arrowsAt(id: string): Iterable<string>;
  /** Itself included, also when it is not in a group. */
  groupOf(id: string): Iterable<string>;
}
export interface Places extends Content {
  readonly frames: readonly FrameElement[];
}

/**
 * The frame whose content this element is, or `null`. An attached arrow has no place of its own: it
 * is where the elements at its ends are, when those are in the same frame.
 */
export function frameOf(element: CanvasElement, get: Get): FrameElement | null {
  if (isFrame(element)) return null;
  const [from, to] = attachedTo(element, get);
  if (from) {
    const frame = frameOf(from, get);
    return !to || frameOf(to, get)?.id === frame?.id ? frame : null;
  }
  const frame = element.frameId ? get(element.frameId) : undefined;
  if (!frame || !isFrame(frame)) return null;
  return intersects(shapeBounds(element), shapeBounds(frame)) ? frame : null;
}

/**
 * With the arrows between its elements, and with the rest of a group that was put in the frame and
 * reaches out of it. `get` can give other versions of the elements than the ones that the board has,
 * such as the ones that are saved while someone drags them.
 */
export function contentOf(
  { id: frameId }: CanvasElement,
  board: Content,
  get: Get = board.get,
): CanvasElement[] {
  const content = new Map<string, CanvasElement>();
  const groups = new Set<string>();
  for (const id of board.withFrameId(frameId)) {
    const element = get(id);
    if (!element || !hasPlace(element, get) || frameOf(element, get)?.id !== frameId) continue;
    content.set(id, element);
    if (!element.groupId || groups.has(element.groupId)) continue;
    groups.add(element.groupId);
    for (const memberId of board.groupOf(id)) {
      const member = get(memberId);
      if (member && member.frameId === frameId && hasPlace(member, get))
        content.set(memberId, member);
    }
  }
  for (const id of [...content.keys()])
    for (const arrowId of board.arrowsAt(id)) {
      const arrow = get(arrowId);
      if (arrow && attachedTo(arrow, get).every((target) => content.has(target.id)))
        content.set(arrowId, arrow);
    }
  return [...content.values()];
}

/**
 * The part of the content that has to change when its frame moves. An arrow follows the elements at
 * its ends, and only its loose end and its points need to be moved.
 */
export function movesAlong(element: CanvasElement, get: Get): boolean {
  if (element.locked) return false;
  return element.type !== 'arrow' || hasPoints(element) || attachedTo(element, get).length < 2;
}

/** For the list of elements, which has no index of what is in a frame. */
export function countContent(
  frame: FrameElement,
  elements: ReadonlyMap<string, CanvasElement>,
): number {
  const get = (id: string) => elements.get(id);
  const inFrame: string[] = [];
  const arrows = new Map<string, string[]>();
  const groups = new Map<string, string[]>();
  const add = (to: Map<string, string[]>, key: string, id: string) => {
    const ids = to.get(key);
    if (ids) ids.push(id);
    else to.set(key, [id]);
  };
  for (const element of elements.values()) {
    if (element.frameId === frame.id) {
      inFrame.push(element.id);
      if (element.groupId) add(groups, element.groupId, element.id);
    }
    for (const target of attachedTo(element, get)) add(arrows, target.id, element.id);
  }
  return contentOf(frame, {
    get,
    withFrameId: () => inFrame,
    arrowsAt: (id) => arrows.get(id) ?? [],
    groupOf: (id) => groups.get(get(id)?.groupId ?? '') ?? [id],
  }).length;
}

/** The frame that something with these bounds goes into. */
export function frameUnder(bounds: Bounds, frames: readonly FrameElement[]): FrameElement | null {
  return frameFinder(frames)(bounds);
}

/** The same for many elements, without working out the boxes of the frames for each one. */
export function frameFinder(
  frames: readonly FrameElement[],
): (bounds: Bounds) => FrameElement | null {
  // From the top, so the first one that fits is the one.
  const boxes = [...frames]
    .sort((a, b) => comparePaintOrder(b, a))
    .map((frame) => ({ frame, box: shapeBounds(frame) }));
  return (bounds) => boxes.find(({ box }) => fitsIn(bounds, box))?.frame ?? null;
}

function fitsIn(bounds: Bounds, box: Bounds): boolean {
  const x = (bounds.minX + bounds.maxX) / 2;
  const y = (bounds.minY + bounds.maxY) / 2;
  const middle = { minX: x, minY: y, maxX: x, maxY: y };
  // A background is around the frame, and not in it.
  return containsBounds(box, middle) && !containsBounds(bounds, box);
}

const hasPlace = (element: CanvasElement, get: Get) =>
  !isFrame(element) && attachedTo(element, get).length === 0;

/** What goes in and out as one: a group, or an element that is not in one. */
interface Unit {
  readonly elements: readonly CanvasElement[];
  readonly bounds: Bounds;
}

export function unitsOf(elements: Iterable<CanvasElement>, board: Places): Unit[] {
  const seen = new Set<string>();
  const units: Unit[] = [];
  for (const element of elements) {
    if (seen.has(element.id) || !hasPlace(element, board.get)) continue;
    const members = Array.from(board.groupOf(element.id), board.get).filter(
      (member) => member !== undefined && hasPlace(member, board.get),
    ) as CanvasElement[];
    for (const { id } of members) seen.add(id);
    const bounds = unionBounds(members.map(shapeBounds));
    if (bounds) units.push({ elements: members, bounds });
  }
  return units;
}

/** What to write as the `frameId` of each element. Only what is not already so. */
export type Placements = Map<string, string | null>;

/** For the elements that someone drew, moved or changed, on the board as it is afterwards. */
export function placeByMiddle(moved: Iterable<CanvasElement>, board: Places): Placements {
  const placements: Placements = new Map();
  const find = frameFinder(board.frames);
  for (const unit of unitsOf(moved, board)) place(unit, find(unit.bounds), board, placements);
  return placements;
}

/**
 * For elements that someone just grouped. A group is in one frame or in none, or it would come apart
 * when the frame moves. When all of them already agree, nothing goes in or out.
 */
export function placeGroup(members: readonly CanvasElement[], board: Places): Placements {
  const frames = members
    .filter((element) => hasPlace(element, board.get))
    .map((element) => frameOf(element, board.get)?.id);
  return new Set(frames).size > 1 ? placeByMiddle(members, board) : new Map();
}

/**
 * For a frame that someone drew or resized: what is under it goes in, and what was in it can go out.
 * `nearby` has at least the elements that touch the frame.
 */
export function placeUnder(
  frame: FrameElement,
  nearby: Iterable<CanvasElement>,
  board: Places,
): Placements {
  const placements: Placements = new Map();
  const find = frameFinder(board.frames);
  const inside = Array.from(board.withFrameId(frame.id), board.get).filter(
    (element) => element !== undefined,
  );
  for (const unit of unitsOf([...inside, ...nearby], board)) {
    const under = find(unit.bounds);
    const isAbout =
      under?.id === frame.id || unit.elements.some(({ frameId }) => frameId === frame.id);
    if (isAbout) place(unit, under, board, placements);
  }
  return placements;
}

function place(
  { elements }: Unit,
  frame: FrameElement | null,
  { get }: Places,
  placements: Placements,
): void {
  for (const { id, frameId, locked } of elements) {
    if (locked || (frameId ?? null) === (frame?.id ?? null)) continue;
    // Its frame was deleted. If someone undoes that, the element is in it again.
    if (!frame && frameId && !get(frameId)) continue;
    placements.set(id, frame?.id ?? null);
  }
}

/**
 * A frame that moves takes nothing in. But an element far away can still say this frame, and it would
 * be content again as soon as the frame touches it. `content` is what was in the frame before.
 */
export function leaveOut(
  frameId: string,
  content: { has(id: string): boolean },
  board: Content,
  placements: Placements,
): void {
  for (const id of board.withFrameId(frameId)) {
    const element = board.get(id);
    if (!element || element.locked || content.has(id)) continue;
    if (attachedTo(element, board.get).length > 0) continue;
    if (frameOf(element, board.get)?.id === frameId && !placements.has(id))
      placements.set(id, null);
  }
}

/** The changes with the frame of each element, and with the elements that only change that. */
export function withFrames(
  changed: readonly CanvasElement[],
  placements: Placements,
  get: Get,
): CanvasElement[] {
  const left = new Map(placements);
  const placed = (element: CanvasElement) => {
    const frameId = left.get(element.id);
    left.delete(element.id);
    return frameId === undefined ? element : ({ ...element, frameId } as CanvasElement);
  };
  const all = changed.map(placed);
  for (const id of [...left.keys()]) {
    const element = get(id);
    if (element) all.push(placed(element));
  }
  return all;
}

/** The first of "Frame 1", "Frame 2" and so on that no frame has. */
export function nextFrameName(frames: Iterable<FrameElement>): string {
  const names = new Set(Array.from(frames, frameName));
  let number = 1;
  while (names.has(`Frame ${number}`)) number++;
  return `Frame ${number}`;
}
