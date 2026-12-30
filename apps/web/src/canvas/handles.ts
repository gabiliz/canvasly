import type { CanvasElement } from '@canvasly/shared';
import { type Camera, worldToScreen } from './camera.ts';
import { arrowPieces, boxCenter, isElbow, isFrame } from './elements.ts';
import { distance, type Point, rotatePoint } from './geometry.ts';
import type { Handle } from './machine.ts';
import { keepsAspect, RESIZE_HANDLES, type ResizeHandle, selectionFrame } from './transform.ts';

export interface HandlePosition {
  readonly handle: Handle;
  readonly screen: Point;
  readonly cursor: string;
}

const HANDLE_REACH = 9;
const ROTATE_DISTANCE = 26;
/** On a shorter side, the middle handle would cover the corners. */
const MIN_SIDE = 40;
/** Of an arrow, so that its middle can be told apart from its ends. */
const MIN_PIECE = 24;
const RESIZE_CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'] as const;

/** The handles of a selection, in screen pixels, so they keep their size at any zoom. */
export function selectionHandles(
  elements: readonly CanvasElement[],
  camera: Camera,
): HandlePosition[] {
  const [first] = elements;
  if (elements.length === 1 && first?.type === 'arrow') {
    const { start, end } = first;
    const place = (handle: Handle, point: Point, cursor: string) => ({
      handle,
      screen: worldToScreen(camera, point),
      cursor,
    });
    return [
      ...arrowPieces(first).flatMap(({ middle, length }, point) =>
        length * camera.zoom < MIN_PIECE ? [] : place({ point, isNew: true }, middle, 'grab'),
      ),
      ...(isElbow(first) ? [] : (first.points ?? [])).map((at, point) =>
        place({ point, isNew: false }, at, 'move'),
      ),
      place('start', start, 'move'),
      place('end', end, 'move'),
    ];
  }

  const frame = selectionFrame(elements);
  if (!frame) return [];
  const center = worldToScreen(camera, boxCenter(frame));
  const width = frame.width * camera.zoom;
  const height = frame.height * camera.zoom;
  const place = (x: number, y: number) =>
    rotatePoint({ x: center.x + x, y: center.y + y }, center, frame.rotation);

  const handles: HandlePosition[] = [];
  const cornersOnly = keepsAspect(elements);
  for (const handle of Object.keys(RESIZE_HANDLES) as ResizeHandle[]) {
    const { x, y } = RESIZE_HANDLES[handle];
    if (x === 0 && (cornersOnly || width < MIN_SIDE)) continue;
    if (y === 0 && (cornersOnly || height < MIN_SIDE)) continue;
    const angle = Math.atan2(y, x) + frame.rotation;
    // Eight directions share four cursors, because a cursor has no front or back.
    const eighth = ((Math.round(angle / (Math.PI / 4)) % 4) + 4) % 4;
    handles.push({
      handle,
      screen: place((x * width) / 2, (y * height) / 2),
      cursor: RESIZE_CURSORS[eighth] ?? 'move',
    });
  }
  // A frame is always straight, and its name is over it.
  if (elements.some(isFrame)) return handles;
  handles.push({
    handle: 'rotate',
    screen: place(0, -height / 2 - ROTATE_DISTANCE),
    cursor: 'grab',
  });
  return handles;
}

export function handleAt(handles: readonly HandlePosition[], screen: Point): HandlePosition | null {
  let best: HandlePosition | null = null;
  for (const handle of handles) {
    const reach = distance(handle.screen, screen);
    if (reach <= HANDLE_REACH && (!best || reach < distance(best.screen, screen))) best = handle;
  }
  return best;
}
