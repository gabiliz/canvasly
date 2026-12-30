import { worldToScreen } from '../canvas/camera.ts';
import type { CanvasEngine } from '../canvas/engine.ts';
import type { Point } from '../canvas/geometry.ts';
import { LaserTrail } from '../canvas/laser-trail.ts';
import styles from './collaboration.module.css';
import { personColor } from './colors.ts';
import { ease } from './easing.ts';
import type { Presence } from './presence.ts';

/** In screen pixels. Closer than this, the cursor is where it should be. */
const CLOSE_ENOUGH = 0.25;

interface Cursor {
  readonly node: HTMLElement;
  /** In world coordinates, so the cursor stays on the board while this user pans. */
  shown: Point;
  target: Point;
}

/**
 * Draws the cursors of the others, and the trails of their lasers. The cursors only ever move with
 * `transform`. They change many
 * times per second, so React does not know about them and no canvas is redrawn for them.
 */
export function showCursors(
  container: HTMLElement,
  engine: CanvasEngine,
  presence: Presence,
): () => void {
  const cursors = new Map<number, Cursor>();
  const trails = new Map<number, LaserTrail>();
  let frame = 0;
  let lastFrame: number | null = null;

  const requestFrame = () => {
    if (frame === 0) frame = requestAnimationFrame(draw);
  };

  const draw = (now: number) => {
    frame = 0;
    const elapsed = lastFrame === null ? 0 : now - lastFrame;
    const { camera } = engine.store.getState();
    let moving = false;
    for (const cursor of cursors.values()) {
      const { node, shown, target } = cursor;
      const next = { x: ease(shown.x, target.x, elapsed), y: ease(shown.y, target.y, elapsed) };
      const distance = Math.hypot(next.x - target.x, next.y - target.y) * camera.zoom;
      cursor.shown = distance < CLOSE_ENOUGH ? target : next;
      if (cursor.shown !== target) moving = true;
      const { x, y } = worldToScreen(camera, cursor.shown);
      node.style.transform = `translate(${x}px, ${y}px)`;
    }
    for (const [id, trail] of trails) trail.draw(presence.peers.get(id)?.laser ?? [], camera);
    // Starts the clock again after a pause, so the first step is not a jump.
    lastFrame = moving ? now : null;
    if (moving) requestFrame();
  };

  const update = () => {
    for (const [id, { node }] of cursors) {
      if (presence.peers.get(id)?.cursor) continue;
      node.remove();
      cursors.delete(id);
    }
    for (const [id, trail] of trails) {
      if (presence.peers.get(id)?.laser?.length) continue;
      trail.node.remove();
      trails.delete(id);
    }
    for (const [id, { cursor: target, laser, user }] of presence.peers) {
      const isPointing = laser !== undefined && laser.length > 0;
      // Apart from the cursor, because a finger that was lifted has none and its trail is still there.
      if (isPointing && !trails.has(id)) {
        const trail = new LaserTrail(personColor(user.id));
        // Under all of the cursors.
        container.prepend(trail.node);
        trails.set(id, trail);
      }
      if (!target) continue;
      const cursor = cursors.get(id);
      if (cursor) {
        cursor.target = target;
        // The trail arrives in steps, and a cursor that glides would be behind the end of it.
        if (isPointing) cursor.shown = target;
        continue;
      }
      const node = createCursor(user.name, personColor(user.id));
      container.append(node);
      cursors.set(id, { node, shown: target, target });
    }
    requestFrame();
  };

  const unsubscribe = [
    presence.subscribe(update),
    engine.store.subscribe((state, before) => {
      if (state.camera !== before.camera && cursors.size + trails.size > 0) requestFrame();
    }),
  ];
  update();
  return () => {
    for (const stop of unsubscribe) stop();
    cancelAnimationFrame(frame);
    container.replaceChildren();
  };
}

function createCursor(name: string, color: string): HTMLElement {
  const node = document.createElement('div');
  node.className = styles.cursor ?? '';
  node.style.color = color;
  node.innerHTML =
    '<svg width="20" height="20" viewBox="0 0 20 20"><path d="M2 2l5.500 15 2.500-6.500L16.500 8z"/></svg>';
  const label = document.createElement('span');
  label.className = styles.cursorName ?? '';
  label.style.backgroundColor = color;
  label.textContent = name;
  node.append(label);
  return node;
}
