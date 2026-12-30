/**
 * Order, groups, locks and alignment, and what happens to the elements around the ones that change.
 * The engine writes the results.
 */
import type { ArrowElement, CanvasElement } from '@canvasly/shared';
import { attachedTo, releaseBindings } from './bindings.ts';
import {
  boxCenter,
  type FrameElement,
  hasPoints,
  isBox,
  isFrame,
  shapeBounds,
} from './elements.ts';
import {
  contentOf,
  frameOf,
  leaveOut,
  movesAlong,
  type Placements,
  placeByMiddle,
  placeGroup,
  withFrames,
} from './frames.ts';
import { type Bounds, type Point, unionBounds } from './geometry.ts';
import { comparePaintOrder, Scene } from './scene.ts';
import { translate } from './transform.ts';

type Elements = ReadonlyMap<string, CanvasElement>;
/** An element with the ends of an attached arrow where its elements are now. */
type OnScreen = (id: string) => CanvasElement | undefined;

const NEW_ELEMENT_OFFSET = 20;
/** In world units. Less than this is rounding, and not worth a change. */
const SAME_PLACE = 1e-6;

export type Alignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export type ArrangeAction =
  | 'front'
  | 'back'
  | 'group'
  | 'ungroup'
  | 'lock'
  | 'unlock'
  | Alignment
  | 'spaceAcross'
  | 'spaceDown';

/** What the selection allows. */
export interface Arrangeable {
  readonly locked: number;
  readonly unlocked: number;
  readonly canGroup: boolean;
  readonly canUngroup: boolean;
  /** How many there are to align, where a group is one. */
  readonly things: number;
  /** Not all of them are held in place by a lock. */
  readonly canMove: boolean;
}

/** A frame is not part of a group. */
const canBeGrouped = (element: CanvasElement): element is Exclude<CanvasElement, FrameElement> =>
  isUnlocked(element) && !isFrame(element);

/** What is aligned as one: a group, or an element that is not in one. */
interface Thing {
  readonly elements: readonly CanvasElement[];
  /** Arrows of the group with one end attached. They do not count, but their loose end goes along. */
  readonly followers: readonly CanvasElement[];
  /** Moving only a part of a group would break it up, so one locked element holds all of it. */
  readonly isFixed: boolean;
}
interface PlacedThing extends Thing {
  readonly bounds: Bounds;
}

export const isUnlocked = ({ locked }: CanvasElement): boolean => !locked;

export function arrangeableOf(selected: readonly CanvasElement[], elements: Elements): Arrangeable {
  const unlocked = selected.filter(isUnlocked);
  const groups = groupsIn(selected);
  const groupable = selected.filter(canBeGrouped);
  const [first] = groupable;
  const isOneGroup =
    isGrouped(first, groups) && groupable.every(({ groupId }) => groupId === first?.groupId);
  const things = thingsIn(selected, elements);
  return {
    locked: selected.length - unlocked.length,
    unlocked: unlocked.length,
    canGroup: groupable.length > 1 && !isOneGroup,
    canUngroup: unlocked.some((element) => isGrouped(element, groups)),
    things: things.length,
    canMove: things.some(({ isFixed }) => !isFixed),
  };
}

export function canArrange(
  action: ArrangeAction,
  { locked, unlocked, canGroup, canUngroup, things, canMove }: Arrangeable,
): boolean {
  switch (action) {
    case 'front':
    case 'back':
    case 'lock':
      return unlocked > 0;
    case 'unlock':
      return locked > 0;
    case 'group':
      return canGroup;
    case 'ungroup':
      return canUngroup;
    case 'spaceAcross':
    case 'spaceDown':
      return things > 2 && canMove;
    default:
      return things > 1 && canMove;
  }
}

/**
 * The elements that the action changes. Give them as they are saved: the ends that an attached arrow
 * has on screen are computed, and must not be written.
 */
export function arrange(
  action: ArrangeAction,
  selected: readonly CanvasElement[],
  elements: Elements,
): CanvasElement[] {
  switch (action) {
    case 'front':
    case 'back':
      return reorder(selected, elements, action);
    case 'group': {
      const groupId = crypto.randomUUID();
      const grouped = selected.filter(canBeGrouped).map((element) => ({ ...element, groupId }));
      if (![...elements.values()].some(isFrame)) return grouped;
      const after = new Map(elements);
      for (const element of grouped) after.set(element.id, element);
      const placements = placeGroup(grouped, new Scene(after.values()));
      return withFrames(grouped, placements, (id) => elements.get(id));
    }
    case 'ungroup': {
      const groups = groupsIn(selected);
      return selected
        .filter(canBeGrouped)
        .filter((element) => isGrouped(element, groups))
        .map((element) => ({ ...element, groupId: null }));
    }
    case 'lock':
      return selected.filter(isUnlocked).map((element) => ({ ...element, locked: true }));
    case 'unlock':
      return selected
        .filter((element) => !isUnlocked(element))
        .map((element) => ({ ...element, locked: false }));
    case 'spaceAcross':
    case 'spaceDown':
      return space(selected, elements, action === 'spaceAcross' ? 'x' : 'y');
    default:
      return align(selected, elements, action);
  }
}

/** Over or under everything else, in the order that they have among themselves. */
function reorder(
  selected: readonly CanvasElement[],
  elements: Elements,
  to: 'front' | 'back',
): CanvasElement[] {
  const moving = selected.filter(isUnlocked).sort(comparePaintOrder);
  const ids = new Set(moving.map(({ id }) => id));
  const isBeyond = (a: CanvasElement, b: CanvasElement) =>
    to === 'front' ? comparePaintOrder(a, b) > 0 : comparePaintOrder(a, b) < 0;
  let edge: CanvasElement | undefined;
  for (const element of elements.values())
    if (!ids.has(element.id) && (!edge || isBeyond(element, edge))) edge = element;
  const nearest = to === 'front' ? moving[0] : moving.at(-1);
  if (!edge || !nearest || isBeyond(nearest, edge)) return [];
  const first = to === 'front' ? edge.z + 1 : edge.z - moving.length;
  return moving
    .map((element, index) => ({ ...element, z: first + index }))
    .filter(({ id, z }) => elements.get(id)?.z !== z);
}

function align(
  selected: readonly CanvasElement[],
  elements: Elements,
  to: Alignment,
): CanvasElement[] {
  const things = placedThings(selected, elements);
  const all = unionBounds(things.map(({ bounds }) => bounds));
  if (!all) return [];
  const distances: Record<Alignment, (bounds: Bounds) => Point> = {
    left: ({ minX }) => ({ x: all.minX - minX, y: 0 }),
    center: ({ minX, maxX }) => ({ x: (all.minX + all.maxX - minX - maxX) / 2, y: 0 }),
    right: ({ maxX }) => ({ x: all.maxX - maxX, y: 0 }),
    top: ({ minY }) => ({ x: 0, y: all.minY - minY }),
    middle: ({ minY, maxY }) => ({ x: 0, y: (all.minY + all.maxY - minY - maxY) / 2 }),
    bottom: ({ maxY }) => ({ x: 0, y: all.maxY - maxY }),
  };
  const moves = things.map((thing) => ({ thing, by: distances[to](thing.bounds) }));
  return moveThings(moves, things, elements);
}

/**
 * Equal gaps, which are negative when there is not enough space. The first and the last stay, and so
 * does what is locked: the gaps are then equal on each side of it.
 */
function space(
  selected: readonly CanvasElement[],
  elements: Elements,
  axis: 'x' | 'y',
): CanvasElement[] {
  const startOf = ({ bounds }: PlacedThing) => (axis === 'x' ? bounds.minX : bounds.minY);
  const endOf = ({ bounds }: PlacedThing) => (axis === 'x' ? bounds.maxX : bounds.maxY);
  const things = placedThings(selected, elements).sort(
    (a, b) => startOf(a) - startOf(b) || endOf(a) - endOf(b),
  );
  const moves: Move[] = [];
  let previous = 0;
  for (const [index, thing] of things.entries()) {
    if (index === 0 || (!thing.isFixed && index < things.length - 1)) continue;
    const before = things[previous];
    const between = things.slice(previous + 1, index);
    previous = index;
    if (!before) continue;
    const taken = between.reduce((sum, each) => sum + endOf(each) - startOf(each), 0);
    const gap = (startOf(thing) - endOf(before) - taken) / (between.length + 1);
    let next = endOf(before) + gap;
    for (const each of between) {
      const by = next - startOf(each);
      moves.push({ thing: each, by: axis === 'x' ? { x: by, y: 0 } : { x: 0, y: by } });
      next += endOf(each) - startOf(each) + gap;
    }
  }
  return moveThings(moves, things, elements);
}

interface Move {
  readonly thing: Thing;
  readonly by: Point;
}

/** Also moves the content of the frames, and says in which frame each element is afterwards. */
function moveThings(
  moves: readonly Move[],
  things: readonly Thing[],
  elements: Elements,
): CanvasElement[] {
  const get = (id: string) => elements.get(id);
  const distances = new Map<string, Point>();
  const changed: CanvasElement[] = [];
  for (const { thing, by } of moves) {
    if (thing.isFixed || Math.hypot(by.x, by.y) < SAME_PLACE) continue;
    for (const element of thing.elements) {
      distances.set(element.id, by);
      changed.push(translate(element, by.x, by.y));
    }
    changed.push(...thing.followers.map((arrow) => translate(arrow, by.x, by.y)));
  }
  const frames = [...elements.values()].filter(isFrame);
  const moved = frames.filter(({ id }) => distances.has(id));
  const content = new Set<string>();
  if (moved.length > 0) {
    // What the action moves by itself, or leaves where it is, does not follow its frame.
    const own = new Set(
      things.flatMap((thing) => [...thing.elements, ...thing.followers]).map(({ id }) => id),
    );
    const board = new Scene(elements.values());
    for (const frame of moved) {
      const by = distances.get(frame.id) as Point;
      for (const element of contentOf(frame, board, get)) {
        content.add(element.id);
        if (own.has(element.id) || !movesAlong(element, get)) continue;
        distances.set(element.id, by);
        changed.push(translate(element, by.x, by.y));
      }
    }
  }
  const arrows = carriedArrows(new Set(distances.keys()), elements, get);
  for (const arrow of arrows) {
    const [start, end] = [arrow.startBinding, arrow.endBinding].map((id) =>
      distances.get(id ?? ''),
    );
    if (!start || !end) continue;
    // Its two elements can move by different distances, and the points are between them.
    const [x, y] = [(start.x + end.x) / 2, (start.y + end.y) / 2];
    const points = arrow.points?.map((point) => ({ x: point.x + x, y: point.y + y }));
    changed.push({ ...arrow, points });
  }
  if (frames.length === 0) return changed;

  const after = new Map(elements);
  for (const element of changed) after.set(element.id, element);
  const board = new Scene(after.values());
  const placements = placeByMiddle(
    changed.filter(({ id }) => !content.has(id)),
    board,
  );
  for (const { id } of moved) leaveOut(id, content, board, placements);
  return withFrames(changed, placements, get);
}

function placedThings(selected: readonly CanvasElement[], elements: Elements): PlacedThing[] {
  return thingsIn(selected, elements).flatMap((thing) => {
    const bounds = unionBounds(thing.elements.map(shapeBounds));
    return bounds ? [{ ...thing, bounds }] : [];
  });
}

/**
 * Attached arrows do not count, because their ends follow what they are attached to. Neither does the
 * content of a frame that is selected too, which goes where the frame goes.
 */
function thingsIn(selected: readonly CanvasElement[], elements: Elements): Thing[] {
  const get = (id: string) => elements.get(id);
  const frames = new Set(
    selected.filter((element) => isFrame(element) && isUnlocked(element)).map(({ id }) => id),
  );
  const followsFrame = (element: CanvasElement) =>
    frames.size > 0 && frames.has(frameOf(element, get)?.id ?? '');
  // A part that is out of the frame goes along when all of the group was put in it.
  const goesWithFrame = (group: readonly CanvasElement[]) =>
    group.some(followsFrame) &&
    group.every(({ frameId }) => frameId === group.find(followsFrame)?.frameId);
  const groups = groupsIn(selected);
  const singles: Thing[] = [];
  const members = new Map<string, { elements: CanvasElement[]; followers: CanvasElement[] }>();
  for (const element of selected) {
    const attached = attachedTo(element, get).length;
    const { groupId } = element;
    if (!groupId || !groups.has(groupId)) {
      if (attached === 0 && !followsFrame(element))
        singles.push({ elements: [element], followers: [], isFixed: !isUnlocked(element) });
      continue;
    }
    if (attached === 2) continue;
    const group = members.get(groupId) ?? { elements: [], followers: [] };
    members.set(groupId, group);
    (attached === 0 ? group.elements : group.followers).push(element);
  }
  const grouped = Array.from(members.values(), (group) => ({
    ...group,
    isFixed: ![...group.elements, ...group.followers].every(isUnlocked),
  })).filter((group) => group.elements.length > 0 && !goesWithFrame(group.elements));
  return [...singles, ...grouped];
}

/** One element that is left of a group is not a group. */
function groupsIn(selected: readonly CanvasElement[]): ReadonlySet<string> {
  const seen = new Set<string>();
  const groups = new Set<string>();
  for (const { groupId } of selected) {
    if (!groupId) continue;
    if (seen.has(groupId)) groups.add(groupId);
    seen.add(groupId);
  }
  return groups;
}

function isGrouped(element: CanvasElement | undefined, groups: ReadonlySet<string>): boolean {
  return !!element?.groupId && groups.has(element.groupId);
}

/**
 * The arrows that lose an element when these are removed. They stay where they are now, and in the
 * frame that they were in. One without any end attached has to say so by itself.
 */
export function releasedArrows(
  removed: ReadonlySet<string>,
  elements: Elements,
  onScreen: OnScreen,
): CanvasElement[] {
  const kept = { has: (id: string) => elements.has(id) && !removed.has(id) };
  const get = (id: string) => elements.get(id);
  const released: CanvasElement[] = [];
  const placements: Placements = new Map();
  for (const element of elements.values()) {
    if (element.type !== 'arrow' || removed.has(element.id)) continue;
    const lost = [element.startBinding, element.endBinding].some(
      (id) => id !== null && !kept.has(id),
    );
    if (!lost) continue;
    const arrow = releaseBindings(onScreen(element.id) ?? element, kept);
    released.push(arrow);
    if (attachedTo(arrow, get).length > 0) continue;
    const frame = frameOf(element, get);
    if (frame && !removed.has(frame.id)) placements.set(arrow.id, frame.id);
    else if (!frame && element.frameId && kept.has(element.frameId)) placements.set(arrow.id, null);
  }
  return withFrames(released, placements, get);
}

/**
 * The arrows with points between two of these elements, which have to move with them. A locked arrow
 * keeps its points where they are.
 */
export function carriedArrows(
  moved: ReadonlySet<string>,
  elements: Elements,
  onScreen: OnScreen,
): ArrowElement[] {
  if (moved.size < 2) return [];
  const isMoving = (id: string | null) => id !== null && moved.has(id);
  return [...elements.values()].flatMap((element) => {
    if (element.type !== 'arrow' || !hasPoints(element) || moved.has(element.id)) return [];
    if (element.locked) return [];
    if (!isMoving(element.startBinding) || !isMoving(element.endBinding)) return [];
    const arrow = onScreen(element.id);
    return arrow?.type === 'arrow' ? [arrow] : [];
  });
}

/** Several elements added in a row would hide each other in the same place. */
export function freePlace({ x, y }: Point, others: readonly CanvasElement[]): Point {
  const middles = others.map((element) =>
    isBox(element)
      ? boxCenter(element)
      : { x: (element.start.x + element.end.x) / 2, y: (element.start.y + element.end.y) / 2 },
  );
  let place = { x, y };
  // The grid moves an element by less than the offset.
  const isTaken = (middle: Point) =>
    Math.abs(middle.x - place.x) < NEW_ELEMENT_OFFSET &&
    Math.abs(middle.y - place.y) < NEW_ELEMENT_OFFSET;
  // Each element takes at most two of these places, so one of them is free. The limit is for
  // coordinates so large that adding the offset does not change them.
  for (let tries = 0; tries < 2 * middles.length && middles.some(isTaken); tries++)
    place = { x: place.x + NEW_ELEMENT_OFFSET, y: place.y + NEW_ELEMENT_OFFSET };
  return place;
}
