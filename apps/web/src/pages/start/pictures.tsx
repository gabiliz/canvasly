/** Drawings of boards in plain SVG, so that this page does not download the canvas. */
import { useId } from 'react';
import styles from './start.module.css';

const SANS = 'var(--forge-font-family-sans)';
// The same family as the headings, so these need no other font file.
const HAND = '"Canvasly Start Hand", "Canvasly Start Hand Fallback", cursive';
const ROUNDED = 'ui-rounded, system-ui, sans-serif';
const MONO = 'ui-monospace, Menlo, Consolas, monospace';

interface Look {
  readonly paper: string;
  readonly grid: 'dots' | 'lines' | 'ruled' | 'none';
  readonly gridColor: string;
  readonly ink: string;
  readonly isHandDrawn: boolean;
  readonly corner: number;
  readonly font: string;
  readonly width: number;
  readonly fills: readonly [string, string, string];
  readonly note: string;
}

const STUDIO: Look = {
  paper: '#fbfcfb',
  grid: 'dots',
  gridColor: '#c3d3cd',
  ink: '#14231f',
  isHandDrawn: false,
  corner: 12,
  font: SANS,
  width: 2,
  fills: ['#d5efe6', '#ffe3a3', '#ffd2c2'],
  note: '#ffe08a',
};

/** The board styles, in the order of the thumbnails. */
const LOOKS = {
  notebook: {
    paper: '#fdf8ec',
    grid: 'ruled',
    gridColor: '#c9dbea',
    ink: '#2b3354',
    isHandDrawn: true,
    corner: 6,
    font: HAND,
    width: 2,
    fills: ['#dbe8f7', '#fbe6a8', '#f8d3cf'],
    note: '#fdeb9b',
  },
  cuttingMat: {
    paper: '#0f6659',
    grid: 'lines',
    gridColor: '#ffffff2b',
    ink: '#f4fbf8',
    isHandDrawn: false,
    corner: 4,
    font: SANS,
    width: 2.2,
    fills: ['#1c7a6b', '#0c463d', '#2b8c7b'],
    note: '#ffd98a',
  },
  blueprint: {
    paper: '#173a63',
    grid: 'lines',
    gridColor: '#ffffff1f',
    ink: '#e6f0fb',
    isHandDrawn: false,
    corner: 0,
    font: MONO,
    width: 1.5,
    fills: ['none', 'none', 'none'],
    note: '#cfe3f8',
  },
  chalkboard: {
    paper: '#2a312f',
    grid: 'none',
    gridColor: 'none',
    ink: '#f3efe4',
    isHandDrawn: true,
    corner: 6,
    font: HAND,
    width: 2.6,
    fills: ['none', 'none', 'none'],
    note: '#f3d98b',
  },
  stickers: {
    paper: '#fff1e6',
    grid: 'none',
    gridColor: 'none',
    ink: '#2a1d2e',
    isHandDrawn: false,
    corner: 28,
    font: ROUNDED,
    width: 3.5,
    fills: ['#8fd9c4', '#ffc94d', '#ff9c86'],
    note: '#ffe27a',
  },
  studio: STUDIO,
} satisfies Record<string, Look>;

function Grid({ look }: { look: Look }) {
  if (look.grid === 'dots') return <circle cx="12" cy="12" r="1.3" fill={look.gridColor} />;
  if (look.grid === 'lines') return <path d="M24 0H0V24" fill="none" stroke={look.gridColor} />;
  if (look.grid === 'ruled') return <path d="M0 23.5H24" stroke={look.gridColor} />;
  return null;
}

const roundedRect = (x: number, y: number, width: number, height: number, r: number) =>
  `M${x + r} ${y}h${width - 2 * r}q${r} 0 ${r} ${r}v${height - 2 * r}q0 ${r} ${-r} ${r}` +
  `h${2 * r - width}q${-r} 0 ${-r} ${-r}v${2 * r - height}q0 ${-r} ${r} ${-r}z`;

const CLEAN_ARROWS =
  'M294 146H354m-11-8 11 8-11 8M566 146H630m-11-8 11 8-11 8M462 234C462 330 520 366 604 372m-12-9 12 9-13 7';

/** The shapes as a hand draws them: nothing is quite straight, and the curves stay smooth. */
const HAND_SHAPES = {
  box: 'M117 98C160 92 226 101 279 95Q288 96 286 105C282 132 290 160 285 188Q285 197 276 196C224 192 170 201 118 195Q109 196 110 187C114 160 106 132 111 104Q110 97 117 98Z',
  diamond:
    'M460 67C494 89 524 122 561 145C530 174 496 196 463 227C431 204 400 170 363 147C398 125 428 92 460 67Z',
  ellipse:
    'M640 141C646 108 690 92 735 95C786 96 823 117 821 148C818 181 778 200 727 198C675 199 634 176 638 144C639 139 642 135 646 131',
  arrows:
    'M294 148C312 142 336 150 354 145m-12-8 12 8-10 9M566 144C586 150 610 141 630 147m-12-10 12 10-12 7M461 234C466 332 516 362 604 373m-13-10 13 10-14 6',
  dashed:
    'M618 320C678 314 736 323 796 317Q803 318 802 325C798 356 806 388 801 420Q801 427 794 426C736 422 676 430 619 425Q611 426 612 419C616 388 608 356 613 326Q612 319 618 320Z',
};

/** The same small diagram in every style. */
function Drawing({ look, viewBox }: { look: Look; viewBox: string }) {
  const id = useId();
  const [first, second, third] = look.fills;
  const stroke = {
    stroke: look.ink,
    strokeWidth: look.width,
    strokeLinejoin: 'round',
    strokeLinecap: 'round',
  } as const;
  const diamond =
    look.corner > 16
      ? 'M450 74q12-10 24 0l74 62q12 10 0 20l-74 62q-12 10-24 0l-74-62q-12-10 0-20z'
      : 'M462 66l98 80-98 80-98-80z';
  const shapes = look.isHandDrawn
    ? HAND_SHAPES
    : {
        box: roundedRect(110, 96, 176, 100, look.corner),
        diamond,
        ellipse: 'M638 146a92 52 0 1 0 184 0a92 52 0 1 0-184 0z',
        arrows: CLEAN_ARROWS,
        dashed: roundedRect(612, 318, 190, 108, look.corner),
      };
  const label = (x: number, y: number, text: string, size = 20, fill = look.ink) => (
    <text x={x} y={y} textAnchor="middle" fontSize={size} fill={fill}>
      {text}
    </text>
  );
  return (
    <svg
      viewBox={viewBox}
      preserveAspectRatio="xMidYMid slice"
      style={{ fontFamily: look.font }}
      aria-hidden="true"
    >
      <defs>
        <pattern id={`${id}grid`} width="24" height="24" patternUnits="userSpaceOnUse">
          <Grid look={look} />
        </pattern>
      </defs>
      <rect width="900" height="500" fill={look.paper} />
      <rect width="900" height="500" fill={`url(#${id}grid)`} />
      <path d={shapes.box} fill={first} {...stroke} />
      <path d={shapes.diamond} fill={second} {...stroke} />
      <path d={shapes.ellipse} fill={third} {...stroke} />
      <path d={shapes.arrows} fill="none" {...stroke} />
      <rect
        x="128"
        y="296"
        width="170"
        height="150"
        rx={Math.min(look.corner, 18)}
        fill={look.note}
      />
      <path d={shapes.dashed} fill={first} {...stroke} strokeDasharray={look.width * 3} />
      {label(198, 153, 'Sketch')}
      {label(462, 153, 'Good?')}
      {label(730, 153, 'Ship it')}
      {label(596, 128, 'yes', 16)}
      {label(436, 300, 'no', 16)}
      {label(707, 379, 'Try again')}
      {label(213, 366, 'Ask Bruno', 20, '#2a2418')}
      {label(213, 392, 'about fonts', 20, '#2a2418')}
    </svg>
  );
}

function Cursor({ name, color, x, y }: { name: string; color: string; x: number; y: number }) {
  return (
    <span className={styles.cursor} style={{ left: `${x}%`, top: `${y}%` }}>
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M3 2l14 6-6 2.4L8.5 17z" fill={color} stroke="#fff" strokeWidth="1.5" />
      </svg>
      <span style={{ background: color }}>{name}</span>
    </span>
  );
}

/** A board that two people are drawing on. */
export function SharedBoard() {
  return (
    <div className={styles.shot} aria-hidden="true">
      <Drawing look={STUDIO} viewBox="0 0 900 500" />
      <Cursor name="Ana" color="#c2410c" x={66} y={36} />
      <Cursor name="Bruno" color="#9333ea" x={34} y={74} />
    </div>
  );
}

export function BoardStyles() {
  return (
    <div className={styles.styles} aria-hidden="true">
      {Object.entries(LOOKS).map(([name, look]) => (
        <Drawing key={name} look={look} viewBox="150 56 430 268" />
      ))}
    </div>
  );
}

export function Logo() {
  return (
    <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#f4fbf8" />
      <path
        d="M8 21c4-12 6-12 8-5s4 7 8-5"
        fill="none"
        stroke="#0f6659"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}
