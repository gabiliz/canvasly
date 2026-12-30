import type { BoardCommand } from './commands.ts';
import type { Tool } from './machine.ts';

const tool = (value: Tool, label: string, key: string): BoardCommand & { tool: Tool } => ({
  id: `tool-${value}`,
  label,
  shortcuts: [{ key }],
  run: (engine) => engine.setTool(value),
  edits: value !== 'select',
  tool: value,
});

/** In the order of the toolbar. */
export const TOOL_COMMANDS = [
  tool('select', 'Select', 'v'),
  tool('rectangle', 'Rectangle', 'r'),
  tool('diamond', 'Diamond', 'd'),
  tool('ellipse', 'Ellipse', 'o'),
  tool('arrow', 'Arrow', 'a'),
  tool('line', 'Line', 'l'),
  tool('freehand', 'Draw', 'p'),
  tool('highlighter', 'Highlighter', 'h'),
  tool('text', 'Text', 't'),
  tool('sticky', 'Sticky note', 's'),
  tool('frame', 'Frame', 'f'),
  tool('code', 'Code', 'c'),
  tool('eraser', 'Eraser', 'e'),
  tool('laser', 'Laser pointer', 'k'),
];
