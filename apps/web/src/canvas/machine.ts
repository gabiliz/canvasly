import type { ArrowElement, CodeElement, StickyElement, TextElement } from '@canvasly/shared';
import type { FrameElement, ShapeElement } from './elements.ts';
import { distance, type Point } from './geometry.ts';
import type { ResizeHandle } from './transform.ts';

/**
 * The interaction as a finite state machine: a pure function from a state and an event to the next
 * state and some commands. It knows ids and positions, not elements, so it can be tested without a
 * canvas. The engine runs the commands and shows the current gesture (ADR 0002).
 */

/** They draw where the pointer goes. The others make an element of the size that is dragged. */
export type Brush = 'freehand' | 'highlighter';
/** They draw from one point to another, and attach to the elements there. */
export type ArrowTool = 'arrow' | 'line';
export type ShapeTool =
  'rectangle' | 'diamond' | 'ellipse' | 'sticky' | 'text' | 'code' | ArrowTool | Brush;
/** What makes an element. A frame has no style. */
export type DrawingTool = ShapeTool | 'frame';
/** The eraser and the laser make nothing, so they have no style and no element of their own. */
export type Tool = 'select' | 'eraser' | 'laser' | DrawingTool;
export type EditableElement =
  TextElement | StickyElement | CodeElement | ShapeElement | ArrowElement | FrameElement;

/** One of the points that an arrow passes through, or the place for a new one before that index. */
export interface PointHandle {
  readonly point: number;
  readonly isNew: boolean;
}
export type Handle = ResizeHandle | 'rotate' | 'start' | 'end' | PointHandle;

export type Target =
  | { readonly type: 'canvas' }
  | { readonly type: 'element'; readonly id: string; readonly selected: boolean }
  | { readonly type: 'handle'; readonly handle: Handle };

export interface Pointer {
  readonly screen: Point;
  readonly world: Point;
  readonly shift: boolean;
  /** Ctrl or ⌘. Turns snapping and arrow attachment off. */
  readonly mod: boolean;
}

interface Drag {
  readonly start: Pointer;
  readonly current: Pointer;
}

export type Gesture =
  | (Drag & { readonly type: 'marquee' })
  | (Drag & {
      readonly type: 'moving';
      /** With the arrow keys, so there is no button to release. */
      readonly byKeys?: true;
    })
  | (Drag & { readonly type: 'resizing'; readonly handle: ResizeHandle })
  | (Drag & { readonly type: 'rotating' })
  | (Drag & { readonly type: 'connecting'; readonly end: 'start' | 'end' })
  | (Drag & { readonly type: 'bending'; readonly handle: PointHandle })
  | (Drag & {
      readonly type: 'drawing';
      readonly tool: DrawingTool;
      /** False until the pointer goes far enough, so a click can place a default size. */
      readonly moved: boolean;
      readonly path: readonly Point[];
    })
  | (Drag & {
      readonly type: 'erasing';
      /** Everywhere that the pointer has been, because it erases what is between two of them. */
      readonly path: readonly Point[];
    });

export type State =
  | { readonly type: 'idle' }
  | { readonly type: 'panning'; readonly last: Point }
  /** Two fingers move the camera, and from then on nothing starts until all of them are lifted. */
  | { readonly type: 'pinching' }
  /** The button is down, but it is not yet clear if this is a click or a drag. */
  | { readonly type: 'pressing'; readonly start: Pointer; readonly target: Target }
  | { readonly type: 'editing'; readonly element: EditableElement; readonly isNew: boolean }
  /** With the laser. Not a gesture, because it has nothing to do with the elements. */
  | { readonly type: 'pointing' }
  | Gesture;

export type Event =
  | {
      readonly type: 'down';
      readonly pointer: Pointer;
      readonly tool: Tool;
      readonly target: Target;
      readonly pan: boolean;
    }
  | {
      readonly type: 'move';
      readonly pointer: Pointer;
      /** World points since the last event, for the tools that follow it. Browsers send one per frame. */
      readonly path: readonly Point[];
    }
  | { readonly type: 'up'; readonly pointer: Pointer }
  /** There are two fingers. What the first one started has to be cancelled before. */
  | { readonly type: 'pinch' }
  | { readonly type: 'edit'; readonly element: EditableElement; readonly isNew: boolean }
  | { readonly type: 'input'; readonly element: EditableElement }
  /** An arrow key moves the selection, by a distance in world units. */
  | { readonly type: 'nudge'; readonly delta: Point }
  /** Ends the text or the arrow keys, and keeps the result. */
  | { readonly type: 'submit' }
  | { readonly type: 'cancel' };

export type Command =
  | { readonly type: 'select'; readonly id: string; readonly additive: boolean }
  | { readonly type: 'deselect'; readonly id: string }
  | { readonly type: 'clearSelection' }
  /** Of the selected arrow. */
  | { readonly type: 'selectPoint'; readonly point: number }
  | { readonly type: 'pan'; readonly delta: Point }
  /** The first ones of a press start a new trail. */
  | { readonly type: 'point'; readonly path: readonly Point[]; readonly isNew: boolean }
  | { readonly type: 'dropTrail' }
  | { readonly type: 'finishGesture'; readonly gesture: Gesture }
  | {
      readonly type: 'finishEditing';
      readonly element: EditableElement;
      readonly isNew: boolean;
    };

export interface Transition {
  readonly state: State;
  readonly commands: readonly Command[];
}

export const IDLE: State = { type: 'idle' };
/** In screen pixels, so a shaky click does not move things. */
const DRAG_THRESHOLD = 4;
/** Where arrow keys start from. Only the distance matters, and it is exact, so nothing snaps. */
const NO_POINTER: Pointer = {
  screen: { x: 0, y: 0 },
  world: { x: 0, y: 0 },
  shift: false,
  mod: true,
};

export function isBrush(tool: Tool): tool is Brush {
  return tool === 'freehand' || tool === 'highlighter';
}

/** Whether the tool makes elements. */
export function isDrawingTool(tool: Tool): tool is DrawingTool {
  return tool !== 'select' && tool !== 'eraser' && tool !== 'laser';
}

/** Whether the tool makes elements that have a style. */
export function isShapeTool(tool: Tool): tool is ShapeTool {
  return isDrawingTool(tool) && tool !== 'frame';
}

export function isArrowTool(tool: Tool): tool is ArrowTool {
  return tool === 'arrow' || tool === 'line';
}

export function isGesture(state: State): state is Gesture {
  return !['idle', 'panning', 'pinching', 'pressing', 'editing', 'pointing'].includes(state.type);
}

/** Whether the state is on its way to change an element. A marquee only selects. */
export function isEditing(state: State): boolean {
  return state.type === 'editing' || (isGesture(state) && state.type !== 'marquee');
}

export function isMovingByKeys(state: State): boolean {
  return state.type === 'moving' && state.byKeys === true;
}

export function transition(state: State, event: Event): Transition {
  if (event.type === 'cancel')
    return state.type === 'pointing' ? to(IDLE, { type: 'dropTrail' }) : to(IDLE);
  switch (state.type) {
    case 'idle':
      if (event.type === 'down') return press(event);
      if (event.type === 'pinch') return to({ type: 'pinching' });
      if (event.type === 'edit')
        return to({ type: 'editing', element: event.element, isNew: event.isNew });
      if (event.type === 'nudge')
        return to(
          nudge({ type: 'moving', byKeys: true, start: NO_POINTER, current: NO_POINTER }, event),
        );
      return to(state);

    case 'panning':
      if (event.type === 'up') return to(IDLE);
      if (event.type === 'move') {
        const { screen } = event.pointer;
        const delta = { x: screen.x - state.last.x, y: screen.y - state.last.y };
        return to({ type: 'panning', last: screen }, { type: 'pan', delta });
      }
      return to(state);

    case 'pinching':
      return to(state);

    case 'editing':
      if (event.type === 'input') return to({ ...state, element: event.element });
      if (event.type === 'submit')
        return to(IDLE, { type: 'finishEditing', element: state.element, isNew: state.isNew });
      return to(state);

    case 'pointing':
      if (event.type === 'move')
        return to(state, { type: 'point', path: event.path, isNew: false });
      // It can be away from the last move.
      if (event.type === 'up')
        return to(IDLE, { type: 'point', path: [event.pointer.world], isNew: false });
      return to(state);

    case 'pressing':
      if (event.type === 'up') return to(IDLE, ...click(state));
      if (event.type === 'move' && isDrag(state.start, event.pointer))
        return to(startDrag(state, event.pointer));
      return to(state);

    default:
      if (state.type === 'moving' && state.byKeys) {
        if (event.type === 'nudge') return to(nudge(state, event));
        if (event.type === 'submit') return to(IDLE, { type: 'finishGesture', gesture: state });
      }
      if (event.type === 'move') return to(continueDrag(state, event.pointer, event.path));
      if (event.type === 'up')
        return to(IDLE, {
          type: 'finishGesture',
          gesture: continueDrag(state, event.pointer, []),
        });
      return to(state);
  }
}

function to(state: State, ...commands: Command[]): Transition {
  return { state, commands };
}

function isDrag(start: Pointer, current: Pointer): boolean {
  return distance(start.screen, current.screen) >= DRAG_THRESHOLD;
}

function press({ pointer, tool, target, pan }: Extract<Event, { type: 'down' }>): Transition {
  if (pan) return to({ type: 'panning', last: pointer.screen });
  // Also without a drag: a click erases what is under it.
  if (tool === 'eraser')
    return to({ type: 'erasing', start: pointer, current: pointer, path: [pointer.world] });
  if (tool === 'laser')
    return to({ type: 'pointing' }, { type: 'point', path: [pointer.world], isNew: true });
  if (tool !== 'select')
    return to({
      type: 'drawing',
      tool,
      start: pointer,
      current: pointer,
      moved: false,
      path: [pointer.world],
    });
  const pressing: State = { type: 'pressing', start: pointer, target };
  // Selecting now, and not on release, lets one drag select and move an element.
  if (target.type === 'element' && !target.selected)
    return to(pressing, { type: 'select', id: target.id, additive: pointer.shift });
  return to(pressing);
}

function click({ start, target }: Extract<State, { type: 'pressing' }>): Command[] {
  if (target.type === 'canvas') return start.shift ? [] : [{ type: 'clearSelection' }];
  if (target.type === 'handle') {
    const { handle } = target;
    return typeof handle === 'object' && !handle.isNew
      ? [{ type: 'selectPoint', point: handle.point }]
      : [];
  }
  // An element that was not selected was handled when the button went down.
  if (!target.selected) return [];
  return start.shift
    ? [{ type: 'deselect', id: target.id }]
    : [{ type: 'select', id: target.id, additive: false }];
}

function startDrag(
  { start, target }: Extract<State, { type: 'pressing' }>,
  current: Pointer,
): Gesture {
  const drag = { start, current };
  if (target.type === 'canvas') return { type: 'marquee', ...drag };
  if (target.type === 'element') return { type: 'moving', ...drag };
  const { handle } = target;
  if (handle === 'rotate') return { type: 'rotating', ...drag };
  if (typeof handle === 'object') return { type: 'bending', handle, ...drag };
  if (handle === 'start' || handle === 'end') return { type: 'connecting', end: handle, ...drag };
  return { type: 'resizing', handle, ...drag };
}

function nudge(
  state: Extract<Gesture, { type: 'moving' }>,
  { delta }: Extract<Event, { type: 'nudge' }>,
): Gesture {
  const { x, y } = state.current.world;
  return {
    ...state,
    current: { ...state.current, world: { x: x + delta.x, y: y + delta.y } },
  };
}

function continueDrag(gesture: Gesture, current: Pointer, path: readonly Point[]): Gesture {
  if (gesture.type === 'erasing') {
    // A release can be away from the last move.
    const added = path.length > 0 ? path : [current.world];
    return { ...gesture, current, path: [...gesture.path, ...added] };
  }
  if (gesture.type !== 'drawing') return { ...gesture, current };
  return {
    ...gesture,
    current,
    moved: gesture.moved || isDrag(gesture.start, current),
    path: isBrush(gesture.tool) ? [...gesture.path, ...path] : gesture.path,
  };
}
