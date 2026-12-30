import { type CanvasElement, elementSchema } from '@canvasly/shared';
import { z } from 'zod';
import { releaseBindings } from './bindings.ts';
import { comparePaintOrder } from './scene.ts';
import { translate } from './transform.ts';

/** Plain text, so it survives going through another tab, browser or app. */
const clipboardSchema = z.object({
  type: z.literal('canvasly/elements'),
  elements: z.array(elementSchema).min(1),
});

export function serializeElements(elements: readonly CanvasElement[]): string {
  const ids = new Set(elements.map((element) => element.id));
  return JSON.stringify({
    type: 'canvasly/elements',
    // The other board does not have the elements that were left behind.
    elements: elements.map((element) => releaseBindings(element, ids)),
  } satisfies z.input<typeof clipboardSchema>);
}

/** The clipboard can hold anything, so whatever is not valid gives `null`. */
export function parseElements(text: string): CanvasElement[] | null {
  if (!text.includes('canvasly/elements')) return null;
  try {
    return clipboardSchema.parse(JSON.parse(text)).elements;
  } catch {
    return null;
  }
}

/**
 * Copies with new ids, on top of everything, and still attached and grouped together. They are not
 * locked, unless `keepLocks`.
 */
export function cloneElements(
  elements: readonly CanvasElement[],
  offset: { readonly x: number; readonly y: number },
  topZ: number,
  keepLocks = false,
): CanvasElement[] {
  const ids = new Map(elements.map((element) => [element.id, crypto.randomUUID() as string]));
  const groups = new Map<string, string>();
  const newGroup = (id: string) => {
    const group = groups.get(id) ?? crypto.randomUUID();
    groups.set(id, group);
    return group;
  };
  const renamed = (id: string | null) => (id === null ? null : (ids.get(id) ?? null));
  return [...elements].sort(comparePaintOrder).map((element, index) => {
    const copy = {
      ...translate(element, offset.x, offset.y),
      id: renamed(element.id) ?? element.id,
      z: topZ + index + 1,
      ...(element.groupId && { groupId: newGroup(element.groupId) }),
      ...(element.locked && !keepLocks && { locked: false }),
    };
    return copy.type === 'arrow'
      ? { ...copy, startBinding: renamed(copy.startBinding), endBinding: renamed(copy.endBinding) }
      : copy;
  });
}
