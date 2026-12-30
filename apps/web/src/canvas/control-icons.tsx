/** The icons of the bars that are not tools. The names and the shortcuts are on the buttons. */
const PATHS = {
  style:
    'M10 3a7 7 0 100 14c1.500 0 1.800-1 1.300-2-.7-1.300.2-2.500 1.700-2.500h1.500A2.500 2.500 0 0017 10a7 7 0 00-7-7z M6.500 9h.01M9 6.200h.01M12.500 6.800h.01',
  undo: 'M7 4L3.500 7.500 7 11M4 7.500h8a4 4 0 010 8H9',
  redo: 'M13 4l3.500 3.500L13 11M16 7.500H8a4 4 0 000 8h3',
  fit: 'M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4M7 7h6v6H7z',
  grid: 'M3 3h14v14H3zM3 7.700h14M3 12.300h14M7.700 3v14M12.300 3v14',
  arrange: 'M10 3l7 3.500-7 3.500-7-3.500zM3 10l7 3.500 7-3.500M3 13.500L10 17l7-3.500',
  more: 'M4 10h.01M10 10h.01M16 10h.01',
} as const;

export function ControlIcon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      // Dots are lines without length, so they need to be thick to be seen.
      strokeWidth={name === 'more' ? 2.6 : 1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
