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

/**
 * An option that boards from before it do not have. One that only a newer version knows counts as
 * missing, because an element that is not valid would not show at all.
 */
const option = <T extends z.ZodType>(schema: T) => schema.optional().catch(undefined);

/**
 * The color that the look of the board gave. While it is the same as the color of the element, nobody
 * chose that color, and another look can change it. `null` is a color that someone chose.
 */
const fromLook = {
  lookFill: option(fill.nullable()),
  lookStroke: option(color.nullable()),
};

/** Of a shape, which has none until someone writes in it. Missing is `''`, `auto` and 20. */
const writing = {
  text: option(text),
  color: option(textColor),
  fontSize: option(z.number().positive().max(10_000)),
};

const id = z.string().min(1).max(64);

const base = {
  id,
  /** Paint order: higher is on top. Ties are broken by id, so every client agrees. */
  z: z.number().finite(),
  /** Missing is 1. */
  opacity: option(z.number().min(0.1).max(1)),
  /** Protects from accidents. It is not a permission, and the server does not look at it. */
  locked: option(z.boolean()),
};

/** What an element can be part of. A frame can be in neither. */
const together = {
  /** The elements with the same one are selected together. `null` is what is left of a group. */
  groupId: option(id.nullable()),
  /**
   * The frame that it was put in, which can be gone or somewhere else by now. The client has the rule
   * for when it counts. `null` is no frame, like a missing one.
   */
  frameId: option(id.nullable()),
};

/** Position and size before rotating. `rotation` is in radians, clockwise, around the center. */
const place = {
  x: coordinate,
  y: coordinate,
  width: length,
  height: length,
  rotation: z.number().finite(),
};

const box = { ...base, ...together, ...place };

export const rectangleSchema = z
  .object({
    ...box,
    type: z.literal('rectangle'),
    /** Not a type of its own, so that a tab from before it still shows a box in the same place. */
    shape: option(z.enum(['box', 'diamond'])),
    fill,
    stroke: color,
    ...fromLook,
    ...line,
    ...writing,
  })
  .readonly();

export const ellipseSchema = z
  .object({
    ...box,
    type: z.literal('ellipse'),
    fill,
    stroke: color,
    ...fromLook,
    ...line,
    ...writing,
  })
  .readonly();

export const stickySchema = z
  .object({
    ...box,
    type: z.literal('sticky'),
    fill: color,
    lookFill: fromLook.lookFill,
    text,
    color: textColor,
    fontSize: option(z.number().positive().max(10_000)),
  })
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
    lookStroke: fromLook.lookStroke,
    strokeWidth: line.strokeWidth,
    /** A highlighter has an even width and lets what is under it show. */
    brush: z.enum(['pen', 'highlighter']).optional(),
    /** From 0 to 1 inside the box, so resizing only changes the box. */
    points: z.array(pointSchema).min(1).readonly(),
  })
  .readonly();

const head = option(z.enum(['none', 'arrow', 'triangle', 'dot', 'bar']));

export const arrowSchema = z
  .object({
    ...base,
    ...together,
    type: z.literal('arrow'),
    start: pointSchema,
    end: pointSchema,
    /** Id of the element this end is attached to. Its position then comes from that element. */
    startBinding: z.string().nullable(),
    endBinding: z.string().nullable(),
    stroke: color,
    lookStroke: fromLook.lookStroke,
    ...line,
    /** Missing is `none` at the start and `arrow` at the end. A line has `none` at both. */
    startHead: head,
    endHead: head,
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
    /**
     * `elbow` has right angles and goes around the elements at its ends. The path is worked out and
     * not saved, and `bend` and `points` do not count. `null` is what is left when it is taken away.
     */
    route: option(z.enum(['elbow']).nullable()),
    /** In the middle of the arrow. Where that is, and where its lines break, is not saved. */
    ...writing,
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

const none = option(z.undefined());

/** A box with a name, which takes the elements in it along. Its colors come from the board. */
export const frameSchema = z
  .object({
    ...base,
    ...place,
    type: z.literal('frame'),
    /** Missing or empty shows as "Frame". */
    name: option(z.string().max(200)),
    /** Whatever a board says, a frame is not in a group and not in another frame. */
    groupId: none,
    frameId: none,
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
  frameSchema,
]);

export type RectangleElement = z.infer<typeof rectangleSchema>;
export type EllipseElement = z.infer<typeof ellipseSchema>;
export type StickyElement = z.infer<typeof stickySchema>;
export type TextElement = z.infer<typeof textSchema>;
export type FreehandElement = z.infer<typeof freehandSchema>;
export type ArrowElement = z.infer<typeof arrowSchema>;
export type CodeElement = z.infer<typeof codeSchema>;
export type FrameElement = z.infer<typeof frameSchema>;
export type CanvasElement = z.infer<typeof elementSchema>;
export type BoxElement = Exclude<CanvasElement, ArrowElement>;
