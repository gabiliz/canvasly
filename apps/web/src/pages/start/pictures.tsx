/**
 * Drawings of boards in plain SVG, so that this page does not download the canvas. The looks are only
 * data, and importing them keeps these pictures in the colors of the board.
 */
import { useId } from 'react';
import { type BoardLook, LOOKS } from '../../canvas/looks.ts';
import styles from './start.module.css';

const SANS = 'var(--forge-font-family-sans)';
// The same family as the headings, so these need no other font file.
const HAND = '"Canvasly Start Hand", "Canvasly Start Hand Fallback", cursive';
const ROUNDED = 'ui-rounded, system-ui, sans-serif';
const MONO = 'ui-monospace, Menlo, Consolas, monospace';

interface Style {
  readonly look: BoardLook;
  readonly font: string;
}

const STUDIO: Style = { look: LOOKS.studio, font: SANS };

/** In the order of the thumbnails. The big picture above them already is in Studio. */
const STYLES: readonly Style[] = [
  { look: LOOKS.notebook, font: HAND },
  { look: LOOKS.mat, font: SANS },
  { look: LOOKS.blueprint, font: MONO },
  { look: LOOKS.chalk, font: HAND },
  { look: LOOKS.stickers, font: ROUNDED },
  STUDIO,
];

/** About as round as on a board. */
const CORNERS = { square: 0, soft: 12, round: 28 } as const;

function Grid({ look: { settings } }: { look: BoardLook }) {
  const { grid, gridColor, gridStyle } = settings;
  if (!grid) return null;
  if (gridStyle === 'dots') return <circle cx="12" cy="12" r="1.3" fill={gridColor} />;
  if (gridStyle === 'lines') return <path d="M24 0H0V24" fill="none" stroke={gridColor} />;
  return <path d="M0 23.5H24" stroke={gridColor} />;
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
function Drawing({ style: { look, font }, viewBox }: { style: Style; viewBox: string }) {
  const id = useId();
  const { fills, ink, settings, strokeWidth } = look;
  const corner = CORNERS[settings.corners ?? 'soft'];
  const stroke = {
    stroke: ink,
    strokeWidth,
    strokeLinejoin: 'round',
    strokeLinecap: 'round',
  } as const;
  const diamond =
    corner > 16
      ? 'M450 74q12-10 24 0l74 62q12 10 0 20l-74 62q-12 10-24 0l-74-62q-12-10 0-20z'
      : 'M462 66l98 80-98 80-98-80z';
  const shapes =
    settings.lines === 'sketch'
      ? HAND_SHAPES
      : {
          box: roundedRect(110, 96, 176, 100, corner),
          diamond,
          ellipse: 'M638 146a92 52 0 1 0 184 0a92 52 0 1 0-184 0z',
          arrows: CLEAN_ARROWS,
          dashed: roundedRect(612, 318, 190, 108, corner),
        };
  const label = (x: number, y: number, text: string, size = 20, fill = ink) => (
    <text x={x} y={y} textAnchor="middle" fontSize={size} fill={fill}>
      {text}
    </text>
  );
  return (
    <svg
      viewBox={viewBox}
      preserveAspectRatio="xMidYMid slice"
      style={{ fontFamily: font }}
      aria-hidden="true"
    >
      <defs>
        <pattern id={`${id}grid`} width="24" height="24" patternUnits="userSpaceOnUse">
          <Grid look={look} />
        </pattern>
      </defs>
      <rect width="900" height="500" fill={settings.background} />
      <rect width="900" height="500" fill={`url(#${id}grid)`} />
      <path d={shapes.box} fill={fills.rectangle} {...stroke} />
      <path d={shapes.diamond} fill={fills.diamond} {...stroke} />
      <path d={shapes.ellipse} fill={fills.ellipse} {...stroke} />
      <path d={shapes.arrows} fill="none" {...stroke} />
      <rect
        x="128"
        y="296"
        width="170"
        height="150"
        rx={Math.min(corner, 18)}
        fill={fills.sticky}
      />
      <path
        d={shapes.dashed}
        fill={fills.rectangle}
        {...stroke}
        strokeDasharray={strokeWidth * 3}
      />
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
      <Drawing style={STUDIO} viewBox="0 0 900 500" />
      <Cursor name="Ana" color="#c2410c" x={66} y={36} />
      <Cursor name="Bruno" color="#9333ea" x={34} y={74} />
    </div>
  );
}

export function BoardStyles() {
  return (
    <div className={styles.styles} aria-hidden="true">
      {STYLES.map((style) => (
        <Drawing key={style.look.label} style={style} viewBox="150 56 430 268" />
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
