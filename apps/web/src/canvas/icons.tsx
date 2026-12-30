import type { Tool } from './machine.ts';

const PATHS: Record<Tool, string> = {
  select: 'M5 3l12 8-5.5 1L9 17.5z',
  rectangle: 'M3 5h14v10H3z',
  diamond: 'M10 3l7 7-7 7-7-7z',
  ellipse: 'M10 4.5c4 0 7 2.500 7 5.500s-3 5.500-7 5.500-7-2.500-7-5.500 3-5.500 7-5.500z',
  arrow: 'M4 16L16 4M9 4h7v7',
  line: 'M4 16L16 4',
  freehand: 'M3 14c3-9 5-9 5-4s2 6 4 1 3-4 5-3',
  highlighter: 'M7 11l6-7 4 3.5-6 7zM7 11l-1.500 3.500 1 1L11 14.500M3 17.500h9',
  text: 'M4 6V4h12v2M10 4v12M8 16h4',
  code: 'M7 6l-4 4 4 4M13 6l4 4-4 4M11.500 4l-3 12',
  frame: 'M5.500 2.500v15M14.500 2.500v15M2.500 5.500h15M2.500 14.500h15',
  sticky: 'M4 4h12v8l-4 4H4zM16 12h-4v4',
  eraser: 'M9 16l-5-5 8-8 6 6-7 7zM7.500 7.500l6 6M9 16h8',
  laser:
    'M3 17l8-8M13.500 2v2M13.500 9v2M18 6.500h-2M16.700 3.300l-1.400 1.400M10.300 3.300l1.400 1.400M16.700 9.700l-1.400-1.400',
};

export function ToolIcon({ tool }: { tool: Tool }) {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[tool]} />
    </svg>
  );
}
