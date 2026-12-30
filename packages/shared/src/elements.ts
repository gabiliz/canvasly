import { z } from 'zod';

const coordinate = z.number().finite();
const length = z.number().finite().nonnegative();
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const text = z.string().max(10_000);

/**
 * How an element looks, besides its main colors. All of these are optional, because boards from
 * before they existed do not have them. The client decides what a missing one looks like.
 */
const line = {
  strokeWidth: z.number().positive().max(100).optional(),
  dash: z.enum(['solid', 'dashed', 'dotted']).optional(),
};
const fill = z.union([color, z.literal('none')]);
/** `auto` is a color that can be read on what is behind the text. */
const textColor = z.union([color, z.literal('auto')]).optional();

export const pointSchema = z.object({ x: coordinate, y: coordinate }).readonly();

const base = {
  id: z.string().min(1).max(64),
  /** Paint order: higher is on top. Ties are broken by id, so every client agrees. */
  z: z.number().finite(),
};

/** Position and size before rotating. `rotation` is in radians, clockwise, around the center. */
const box = {
  ...base,
  x: coordinate,
  y: coordinate,
  width: length,
  height: length,
  rotation: z.number().finite(),
};

export const rectangleSchema = z
  .object({ ...box, type: z.literal('rectangle'), fill, stroke: color, ...line })
  .readonly();

export const ellipseSchema = z
  .object({ ...box, type: z.literal('ellipse'), fill, stroke: color, ...line })
  .readonly();

export const stickySchema = z
  .object({ ...box, type: z.literal('sticky'), fill: color, text, color: textColor })
  .readonly();

export const textSchema = z
  .object({
    ...box,
    type: z.literal('text'),
    text,
    fontSize: z.number().positive().max(10_000),
    color: textColor,
  })
  .readonly();

export const freehandSchema = z
  .object({
    ...box,
    type: z.literal('freehand'),
    stroke: color,
    strokeWidth: line.strokeWidth,
    /** A highlighter has an even width and lets what is under it show. */
    brush: z.enum(['pen', 'highlighter']).optional(),
    /** From 0 to 1 inside the box, so resizing only changes the box. */
    points: z.array(pointSchema).min(1).readonly(),
  })
  .readonly();

export const arrowSchema = z
  .object({
    ...base,
    type: z.literal('arrow'),
    start: pointSchema,
    end: pointSchema,
    /** Id of the element this end is attached to. Its position then comes from that element. */
    startBinding: z.string().nullable(),
    endBinding: z.string().nullable(),
    stroke: color,
    ...line,
    /**
     * How far the middle of the arrow is from the straight line between its ends, as a share of the
     * length of that line. Positive is to the right of someone walking along the arrow.
     */
    bend: z.number().min(-5).max(5).optional(),
    /**
     * Where the arrow passes between its ends, in world units. They do not move with an element that
     * only one end is attached to. When there are any, `bend` does not count.
     */
    points: z.array(pointSchema).max(200).readonly().optional(),
  })
  .readonly();

export const codeSchema = z
  .object({
    ...box,
    type: z.literal('code'),
    text,
    fontSize: z.number().positive().max(10_000),
    /** The client shows a language or a theme that it does not know as plain text, or in its own. */
    language: z.string().max(40),
    theme: z.string().max(40),
  })
  .readonly();

export const elementSchema = z.discriminatedUnion('type', [
  rectangleSchema,
  ellipseSchema,
  stickySchema,
  textSchema,
  freehandSchema,
  arrowSchema,
  codeSchema,
]);

export type RectangleElement = z.infer<typeof rectangleSchema>;
export type EllipseElement = z.infer<typeof ellipseSchema>;
export type StickyElement = z.infer<typeof stickySchema>;
export type TextElement = z.infer<typeof textSchema>;
export type FreehandElement = z.infer<typeof freehandSchema>;
export type ArrowElement = z.infer<typeof arrowSchema>;
export type CodeElement = z.infer<typeof codeSchema>;
export type CanvasElement = z.infer<typeof elementSchema>;
export type BoxElement = Exclude<CanvasElement, ArrowElement>;
