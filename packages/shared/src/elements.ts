import { z } from 'zod';

const coordinate = z.number().finite();
const length = z.number().finite().nonnegative();
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const text = z.string().max(10_000);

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
  .object({ ...box, type: z.literal('rectangle'), fill: color, stroke: color })
  .readonly();

export const ellipseSchema = z
  .object({ ...box, type: z.literal('ellipse'), fill: color, stroke: color })
  .readonly();

export const stickySchema = z
  .object({ ...box, type: z.literal('sticky'), fill: color, text })
  .readonly();

/** Has no color: it uses the theme's text color, so it can be read on light and dark boards. */
export const textSchema = z
  .object({ ...box, type: z.literal('text'), text, fontSize: z.number().positive().max(10_000) })
  .readonly();

export const freehandSchema = z
  .object({
    ...box,
    type: z.literal('freehand'),
    stroke: color,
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
  })
  .readonly();

export const elementSchema = z.discriminatedUnion('type', [
  rectangleSchema,
  ellipseSchema,
  stickySchema,
  textSchema,
  freehandSchema,
  arrowSchema,
]);

export type RectangleElement = z.infer<typeof rectangleSchema>;
export type EllipseElement = z.infer<typeof ellipseSchema>;
export type StickyElement = z.infer<typeof stickySchema>;
export type TextElement = z.infer<typeof textSchema>;
export type FreehandElement = z.infer<typeof freehandSchema>;
export type ArrowElement = z.infer<typeof arrowSchema>;
export type CanvasElement = z.infer<typeof elementSchema>;
export type BoxElement = Exclude<CanvasElement, ArrowElement>;
