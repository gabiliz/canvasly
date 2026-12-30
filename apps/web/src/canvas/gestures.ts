import type { ArrowElement, CanvasElement, FreehandElement } from '@canvasly/shared';
import { canBind, releaseBindings } from './bindings.ts';
import { type Box, boxCenter, isBox, isFrame, shapeBounds } from './elements.ts';
import { frameFinder } from './frames.ts';
import { type Bounds, boundsOfPoints, type Point, type Size, unionBounds } from './geometry.ts';
import type { Gesture, Pointer, Tool } from './machine.ts';
import { newArrow } from './new-elements.ts';
import type { Scene } from './scene.ts';
import {
  type Guide,
  NO_SNAP,
  type Snap,
  type SnapEdges,
  snapEdgesToGrid,
  snapToElements,
  snapToGrid,
} from './snapping.ts';
import type { ToolStyles } from './styles.ts';
import {
  keepsAspect,
  RESIZE_HANDLES,
  type ResizeHandle,
  resize,
  rotateAbout,
  translate,
} from './transform.ts';

const SNAP_DISTANCE = 6;
const ROTATION_STEP = Math.PI / 12;
const SHAPE_SIZE = { width: 140, height: 90 };
const STICKY_SIZE = { width: 200, height: 200 };
/** Room for a small flow chart. */
const FRAME_SIZE = { width: 480, height: 320 };

/** Of what a click makes. The other tools have the size of a shape. */
const CLICK_SIZES: Partial<Record<Tool, Size>> = { sticky: STICKY_SIZE, frame: FRAME_SIZE };

/** What was true when the gesture started. Every frame starts over from here. */
export interface GestureContext {
  /** The selected elements, with their arrows resolved. */
  readonly elements: readonly CanvasElement[];
  /**
   * The ones among them that are not selected: arrows whose points go along, because both of their
   * ends are attached to what is.
   */
  readonly carried: ReadonlySet<string>;
  /**
   * The content of the frames that move. The engine moves it, by the distance of its frame. It can be
   * selected too, and then it moves with the selection.
   */
  readonly along: ReadonlySet<string>;
  /**
   * Bounds of what can go into a frame while it moves: elements, and groups as one. The box of the
   * selection is `frame`, which has nothing to do with these.
   */
  readonly placed: readonly Bounds[];
  readonly frame: Box | null;
  /** Bounds of the other elements in view, to align with. */
  readonly snapTargets: readonly Bounds[];
  readonly grid: boolean;
  readonly zoom: number;
  readonly scene: Scene;
  /** Identity of the element being drawn. */
  readonly newElement: { readonly id: string; readonly z: number };
  readonly newFrameName: string;
  readonly styles: ToolStyles;
}

export interface GestureResult {
  /** Elements that change or appear. */
  readonly elements: readonly CanvasElement[];
  readonly guides: readonly Guide[];
  /** Element that an arrow is about to attach to. */
  readonly bindTarget: string | null;
  /** Frame that what is dragged would go into. */
  readonly into: string | null;
}

const NOTHING: GestureResult = { elements: [], guides: [], bindTarget: null, into: null };

/** What the elements look like at this point of the gesture. A marquee changes none. */
export function runGesture(gesture: Gesture, context: GestureContext): GestureResult {
  const delta = {
    x: gesture.current.world.x - gesture.start.world.x,
    y: gesture.current.world.y - gesture.start.world.y,
  };
  switch (gesture.type) {
    // Neither changes what an element looks like. The engine fades what the eraser touches.
    case 'marquee':
    case 'erasing':
      return NOTHING;
    case 'moving':
      return move(gesture.current, delta, context);
    case 'resizing':
      return resizeSelection(gesture.current, gesture.handle, delta, context);
    case 'rotating':
      return rotate(gesture.start.world, gesture.current, context);
    case 'connecting': {
      const [arrow] = context.elements;
      return arrow?.type === 'arrow'
        ? connect(arrow, gesture.end, gesture.current, context)
        : NOTHING;
    }
    case 'bending': {
      const [arrow] = context.elements;
      return arrow?.type === 'arrow' ? bend(arrow, gesture, context) : NOTHING;
    }
    case 'drawing':
      return draw(gesture, context);
  }
}

function snap(
  edges: SnapEdges,
  moving: Bounds,
  { mod }: Pointer,
  { grid, snapTargets, zoom }: GestureContext,
): Snap {
  if (mod) return NO_SNAP;
  if (grid) return snapEdgesToGrid(edges);
  return snapToElements(edges, moving, snapTargets, SNAP_DISTANCE / zoom);
}

/**
 * An arrow stays attached only to elements that take part in the same change. But when it comes along
 * with others of its group, or with its frame, nobody chose the arrow, so it stays attached to
 * everything.
 */
export function detached(
  context: Pick<GestureContext, 'elements' | 'along'>,
  changed: readonly CanvasElement[],
): CanvasElement[] {
  const ids = new Set(context.along);
  const groups = new Set<string>();
  for (const element of context.elements) {
    ids.add(element.id);
    if (element.groupId && isBox(element)) groups.add(element.groupId);
  }
  const isKept = ({ id, groupId }: CanvasElement) =>
    context.along.has(id) || (groupId && groups.has(groupId));
  return changed.map((element) => (isKept(element) ? element : releaseBindings(element, ids)));
}

function move(pointer: Pointer, delta: Point, context: GestureContext): GestureResult {
  const selected = context.elements.filter(({ id }) => !context.carried.has(id));
  const bounds = unionBounds(selected.map(shapeBounds));
  if (!bounds) return NOTHING;
  const moved = {
    minX: bounds.minX + delta.x,
    minY: bounds.minY + delta.y,
    maxX: bounds.maxX + delta.x,
    maxY: bounds.maxY + delta.y,
  };
  const edges = {
    x: [moved.minX, (moved.minX + moved.maxX) / 2, moved.maxX],
    y: [moved.minY, (moved.minY + moved.maxY) / 2, moved.maxY],
  };
  const { dx, dy, guides } = snap(edges, moved, pointer, context);
  const by = { x: delta.x + dx, y: delta.y + dy };
  const elements = context.elements.map((element) => translate(element, by.x, by.y));
  return { ...NOTHING, elements: detached(context, elements), guides, into: goesInto(by, context) };
}

/** The first one, because only one element can be outlined. */
function goesInto(by: Point, { placed, scene }: GestureContext): string | null {
  if (placed.length === 0) return null;
  const find = frameFinder(scene.frames);
  for (const { minX, minY, maxX, maxY } of placed) {
    const bounds = { minX: minX + by.x, minY: minY + by.y, maxX: maxX + by.x, maxY: maxY + by.y };
    const frame = find(bounds);
    if (frame) return frame.id;
  }
  return null;
}

function resizeSelection(
  pointer: Pointer,
  handle: ResizeHandle,
  delta: Point,
  context: GestureContext,
): GestureResult {
  const { elements, frame } = context;
  if (!frame) return NOTHING;
  const lockAspect = pointer.shift || keepsAspect(elements);
  let { dx, dy, guides } = NO_SNAP;
  // With a fixed aspect or a rotated box, a side cannot move to a coordinate on its own.
  if (!lockAspect && frame.rotation === 0) {
    const side = RESIZE_HANDLES[handle];
    const x = (side.x === 1 ? frame.x + frame.width : frame.x) + delta.x;
    const y = (side.y === 1 ? frame.y + frame.height : frame.y) + delta.y;
    const moving = {
      minX: side.x === -1 ? x : frame.x,
      maxX: side.x === 1 ? x : frame.x + frame.width,
      minY: side.y === -1 ? y : frame.y,
      maxY: side.y === 1 ? y : frame.y + frame.height,
    };
    const edges = { x: side.x === 0 ? [] : [x], y: side.y === 0 ? [] : [y] };
    ({ dx, dy, guides } = snap(edges, moving, pointer, context));
  }
  const target = { x: delta.x + dx, y: delta.y + dy };
  const resized = resize(elements, frame, handle, target, lockAspect);
  return { ...NOTHING, elements: detached(context, resized), guides };
}

function rotate(start: Point, pointer: Pointer, context: GestureContext): GestureResult {
  const { elements, frame } = context;
  if (!frame) return NOTHING;
  const pivot = boxCenter(frame);
  const angleTo = (point: Point) => Math.atan2(point.y - pivot.y, point.x - pivot.x);
  let angle = angleTo(pointer.world) - angleTo(start);
  if (pointer.shift)
    angle = Math.round((frame.rotation + angle) / ROTATION_STEP) * ROTATION_STEP - frame.rotation;
  // There is no handle to turn a frame, and nothing else may turn it either.
  const rotated = elements.map((element) =>
    isFrame(element) ? element : rotateAbout(element, pivot, angle),
  );
  return { ...NOTHING, elements: detached(context, rotated) };
}

function connect(
  arrow: ArrowElement,
  end: 'start' | 'end',
  pointer: Pointer,
  context: GestureContext,
): GestureResult {
  const other = end === 'start' ? arrow.endBinding : arrow.startBinding;
  const target = bindTargetAt(pointer, context, other);
  const point = context.grid && !pointer.mod ? gridPoint(pointer.world) : pointer.world;
  const changed: ArrowElement =
    end === 'start'
      ? { ...arrow, start: point, startBinding: target }
      : { ...arrow, end: point, endBinding: target };
  return { ...NOTHING, elements: [changed], bindTarget: target };
}

/** The arrow passes under the pointer: through a new point, or through one that it already had. */
function bend(
  arrow: ArrowElement,
  { handle, current }: Extract<Gesture, { type: 'bending' }>,
  { grid }: GestureContext,
): GestureResult {
  const at = grid && !current.mod ? gridPoint(current.world) : current.world;
  const points = [...(arrow.points ?? [])];
  points.splice(handle.point, handle.isNew ? 0 : 1, at);
  return { ...NOTHING, elements: [{ ...arrow, bend: 0, points }] };
}

/** Both ends on the same element would leave an arrow of no length. */
function bindTargetAt(
  { world, mod }: Pointer,
  { scene }: GestureContext,
  other: string | null,
): string | null {
  if (mod) return null;
  const hit = scene.hitTest(world, 0, canBind, true);
  return hit && hit.id !== other ? hit.id : null;
}

function gridPoint(point: Point): Point {
  return { x: snapToGrid(point.x), y: snapToGrid(point.y) };
}

function draw(
  gesture: Extract<Gesture, { type: 'drawing' }>,
  context: GestureContext,
): GestureResult {
  const { tool, start, current, moved, path } = gesture;
  const { newElement, styles } = context;
  switch (tool) {
    case 'text':
    case 'code':
      // Starts empty where the pointer is released. Typing gives it a size.
      return NOTHING;
    case 'freehand':
    case 'highlighter': {
      const bounds = boundsOfPoints(path);
      if (!bounds) return NOTHING;
      const width = bounds.maxX - bounds.minX;
      const height = bounds.maxY - bounds.minY;
      const points = path.map((point) => ({
        x: width === 0 ? 0 : (point.x - bounds.minX) / width,
        y: height === 0 ? 0 : (point.y - bounds.minY) / height,
      }));
      const box = { x: bounds.minX, y: bounds.minY, width, height, rotation: 0 };
      const brush = tool === 'highlighter' ? tool : 'pen';
      const stroke = { ...newElement, type: 'freehand', ...box, points, ...styles[tool], brush };
      return { ...NOTHING, elements: [stroke as FreehandElement] };
    }
    case 'arrow':
    case 'line': {
      if (!moved) return NOTHING;
      const startBinding = bindTargetAt(start, context, null);
      const ends = {
        start: context.grid && !start.mod ? gridPoint(start.world) : start.world,
        end: current.world,
        startBinding,
        endBinding: null,
      };
      const arrow = newArrow(tool, newElement, ends, styles);
      return connect(arrow, 'end', current, context);
    }
    default: {
      const { box, guides } = drawBox(gesture, context);
      return {
        ...NOTHING,
        elements: [boxElement(tool, { ...newElement, ...box }, context)],
        guides,
      };
    }
  }
}

function boxElement(
  tool: 'rectangle' | 'diamond' | 'ellipse' | 'sticky' | 'frame',
  base: Box & GestureContext['newElement'],
  { newFrameName, styles }: GestureContext,
): CanvasElement {
  switch (tool) {
    case 'frame':
      return { ...base, type: 'frame', name: newFrameName };
    case 'sticky':
      return { ...base, type: 'sticky', ...styles.sticky, text: '' };
    case 'diamond':
      return { ...base, type: 'rectangle', shape: 'diamond', ...styles.diamond };
    default:
      return { ...base, type: tool, ...styles[tool] };
  }
}

function drawBox(
  { tool, start, current, moved }: Extract<Gesture, { type: 'drawing' }>,
  context: GestureContext,
): { box: Box; guides: readonly Guide[] } {
  const useGrid = context.grid && !current.mod;
  if (!moved) {
    const size = CLICK_SIZES[tool] ?? SHAPE_SIZE;
    const corner = {
      x: start.world.x - size.width / 2,
      y: start.world.y - size.height / 2,
    };
    return { box: { ...(useGrid ? gridPoint(corner) : corner), ...size, rotation: 0 }, guides: [] };
  }
  const from = useGrid ? gridPoint(start.world) : start.world;
  let to = current.world;
  let guides: readonly Guide[] = [];
  if (current.shift) {
    const side = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
    to = {
      x: from.x + (to.x < from.x ? -side : side),
      y: from.y + (to.y < from.y ? -side : side),
    };
  } else {
    const moving = boundsOfPoints([from, to]) as Bounds;
    const snapped = snap({ x: [to.x], y: [to.y] }, moving, current, context);
    to = { x: to.x + snapped.dx, y: to.y + snapped.dy };
    guides = snapped.guides;
  }
  const { minX, minY, maxX, maxY } = boundsOfPoints([from, to]) as Bounds;
  return {
    box: { x: minX, y: minY, width: maxX - minX, height: maxY - minY, rotation: 0 },
    guides,
  };
}

/** Elements worth aligning with. Lines and strokes have no sides that people line up. */
export function isSnapTarget(element: CanvasElement): boolean {
  return isBox(element) && element.type !== 'freehand';
}
