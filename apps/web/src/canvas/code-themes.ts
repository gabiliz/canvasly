export type TokenKind =
  'plain' | 'comment' | 'keyword' | 'string' | 'number' | 'title' | 'type' | 'name';

export type CodeTheme = Readonly<Record<TokenKind | 'background' | 'border', string>> & {
  readonly label: string;
};

/** Every color can be read on its background: a test checks it. */
export const CODE_THEMES = {
  dark: {
    label: 'Dark',
    background: '#1e2230',
    border: '#3b4259',
    plain: '#dfe4f1',
    comment: '#8d97b3',
    keyword: '#c4a1ff',
    string: '#9ddb8b',
    number: '#ffb074',
    title: '#7cb7ff',
    type: '#5fd6d0',
    name: '#ff9fae',
  },
  light: {
    label: 'Light',
    background: '#ffffff',
    border: '#d0d5de',
    plain: '#1f2937',
    comment: '#5f6b7c',
    keyword: '#7c3aed',
    string: '#1b7a3d',
    number: '#b04a00',
    title: '#1d4ed8',
    type: '#0b6f82',
    name: '#be123c',
  },
  midnight: {
    label: 'Midnight',
    background: '#06283d',
    border: '#1b4b68',
    plain: '#e3f2fb',
    comment: '#86a9be',
    keyword: '#ff9bc7',
    string: '#ffe28a',
    number: '#ff9d7a',
    title: '#7fdcff',
    type: '#8df0c6',
    name: '#c9b8ff',
  },
  sand: {
    label: 'Sand',
    background: '#fbf3e0',
    border: '#e0d3b4',
    plain: '#43382a',
    comment: '#776a55',
    keyword: '#96378f',
    string: '#5a6b00',
    number: '#a8480f',
    title: '#1c639b',
    type: '#1d6f68',
    name: '#b02a37',
  },
} as const satisfies Record<string, CodeTheme>;

export type CodeThemeName = keyof typeof CODE_THEMES;

/** Newer versions can have more of them. */
export function codeTheme(name: string | undefined): CodeTheme {
  return name !== undefined && Object.hasOwn(CODE_THEMES, name)
    ? CODE_THEMES[name as CodeThemeName]
    : CODE_THEMES.dark;
}

export const LANGUAGES: readonly { readonly value: string; readonly label: string }[] = [
  { value: 'plain', label: 'Plain text' },
  { value: 'bash', label: 'Bash' },
  { value: 'csharp', label: 'C#' },
  { value: 'cpp', label: 'C++' },
  { value: 'css', label: 'CSS' },
  { value: 'go', label: 'Go' },
  { value: 'xml', label: 'HTML' },
  { value: 'java', label: 'Java' },
  // It knows JavaScript and JSX too.
  { value: 'typescript', label: 'JavaScript, TypeScript' },
  { value: 'json', label: 'JSON' },
  { value: 'markdown', label: 'Markdown' },
  { value: 'php', label: 'PHP' },
  { value: 'python', label: 'Python' },
  { value: 'ruby', label: 'Ruby' },
  { value: 'rust', label: 'Rust' },
  { value: 'sql', label: 'SQL' },
  { value: 'yaml', label: 'YAML' },
];
