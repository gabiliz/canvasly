import type { BoardSettings } from '@canvasly/shared';
import monoLatin from '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2?url';
import monoLatinExt from '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-ext-400-normal.woff2?url';
import roundedLatin from '@fontsource/nunito/files/nunito-latin-400-normal.woff2?url';
import roundedLatinExt from '@fontsource/nunito/files/nunito-latin-ext-400-normal.woff2?url';
import handLatin from '@fontsource/patrick-hand/files/patrick-hand-latin-400-normal.woff2?url';
import handLatinExt from '@fontsource/patrick-hand/files/patrick-hand-latin-ext-400-normal.woff2?url';

/** `sans` is the font of the interface, which each person already has. */
export type FontName = BoardSettings['font'] | 'mono';

interface WebFont {
  readonly family: string;
  /** For what the font does not have, and until it loads. */
  readonly fallback: string;
  readonly latin: string;
  readonly latinExt: string;
}

const WEB_FONTS: Readonly<Record<Exclude<FontName, 'sans'>, WebFont>> = {
  hand: {
    family: 'Patrick Hand',
    fallback: '"Comic Sans MS", cursive',
    latin: handLatin,
    latinExt: handLatinExt,
  },
  rounded: {
    family: 'Nunito',
    fallback: 'ui-rounded, system-ui, sans-serif',
    latin: roundedLatin,
    latinExt: roundedLatinExt,
  },
  mono: {
    family: 'JetBrains Mono',
    fallback: 'ui-monospace, Menlo, Consolas, monospace',
    latin: monoLatin,
    latinExt: monoLatinExt,
  },
};

/** What Fontsource uses for the same files. */
const LATIN_EXT =
  'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';

const loaded = new Set<FontName>(['sans']);
const loading = new Map<FontName, Promise<void>>();

export const isLoaded = (name: FontName): boolean => loaded.has(name);

/**
 * As in the CSS `font-family`. `sans` is what the page uses for the first one. A font that is not
 * loaded in this thread is left out: Chrome remembers what a canvas used for each of these, so it
 * would go on using the fallback afterwards.
 */
export function fontFamily(name: FontName, sans: string): string {
  if (name === 'sans') return sans;
  const { family, fallback } = WEB_FONTS[name];
  return isLoaded(name) ? `"${family}", ${fallback}` : fallback;
}

/**
 * Makes a font available to this thread, because a worker does not see the ones of the page. When it
 * cannot load, text uses the fallback, and the next call tries again.
 */
export function loadFont(name: FontName): Promise<void> {
  if (name === 'sans' || loaded.has(name) || typeof FontFace === 'undefined')
    return Promise.resolve();
  const current = loading.get(name);
  if (current) return current;
  const { family, latin, latinExt } = WEB_FONTS[name];
  const faces = [
    new FontFace(family, `url("${latin}")`),
    new FontFace(family, `url("${latinExt}")`, { unicodeRange: LATIN_EXT }),
  ];
  const promise = Promise.all(faces.map((face) => face.load()))
    .then(() => {
      for (const face of faces) fontsHere().add(face);
      loaded.add(name);
    })
    .catch(() => {})
    .finally(() => loading.delete(name));
  loading.set(name, promise);
  return promise;
}

function fontsHere(): FontFaceSet {
  return typeof document === 'undefined'
    ? (self as unknown as { fonts: FontFaceSet }).fonts
    : document.fonts;
}

/** The font inside of the CSS, for an SVG file that is opened where there is no such font. */
export async function embeddedFont(name: FontName): Promise<string> {
  if (name === 'sans') return '';
  const { family, latin, latinExt } = WEB_FONTS[name];
  const rule = async (url: string, range = '') =>
    `@font-face{font-family:"${family}";src:url(${await dataUrl(url)}) format("woff2");${range}}`;
  return (
    (await rule(latin)) + (await rule(latinExt, `unicode-range:${LATIN_EXT.replaceAll(' ', '')}`))
  );
}

async function dataUrl(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The font answered ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:font/woff2;base64,${btoa(binary)}`;
}
