import { z } from 'zod';

const color = z
  .union([z.string().regex(/^#[0-9a-f]{6}$/i), z.literal('auto')])
  .catch('auto')
  .default('auto');

/**
 * How the board itself looks, for everyone on it. `auto` follows the theme of each person. Other
 * clients write here too, so a value that is not valid counts as missing.
 */
export const boardSettingsSchema = z
  .object({
    /** `sketch` draws the lines of the shapes as if by hand. */
    lines: z.enum(['clean', 'sketch']).catch('clean').default('clean'),
    /** Missing until someone chooses: square shapes, and an interface with the corners of the theme. */
    corners: z.enum(['square', 'soft', 'round']).optional().catch(undefined),
    font: z.enum(['sans', 'hand', 'rounded']).catch('sans').default('sans'),
    background: color,
    gridColor: color,
    /** Whether the grid shows when someone opens the board. Each person can still hide it. */
    grid: z.boolean().catch(false).default(false),
  })
  .readonly();
export type BoardSettings = z.infer<typeof boardSettingsSchema>;

/** Name of the shared Yjs map with the settings, by name. */
export const SETTINGS_MAP = 'settings';
