/** Splits code by what each part of it is. Big, so `code.ts` only loads it for boards with code. */
import bash from 'highlight.js/lib/languages/bash';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import go from 'highlight.js/lib/languages/go';
import java from 'highlight.js/lib/languages/java';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import php from 'highlight.js/lib/languages/php';
import python from 'highlight.js/lib/languages/python';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import { createLowlight } from 'lowlight';
import type { TokenKind } from './code-themes.ts';

const lowlight = createLowlight({
  bash,
  cpp,
  csharp,
  css,
  go,
  java,
  json,
  markdown,
  php,
  python,
  ruby,
  rust,
  sql,
  typescript,
  xml,
  yaml,
});

export interface Token {
  readonly text: string;
  readonly kind: TokenKind;
}

/** The names that highlight.js gives, without `hljs-`. The ones that are missing are plain text. */
const KINDS: Readonly<Record<string, TokenKind>> = {
  comment: 'comment',
  quote: 'comment',
  keyword: 'keyword',
  literal: 'keyword',
  'selector-tag': 'keyword',
  meta: 'keyword',
  section: 'keyword',
  string: 'string',
  regexp: 'string',
  addition: 'string',
  char: 'string',
  link: 'string',
  number: 'number',
  symbol: 'number',
  bullet: 'number',
  title: 'title',
  name: 'title',
  'selector-class': 'title',
  'selector-id': 'title',
  type: 'type',
  built_in: 'type',
  attr: 'name',
  attribute: 'name',
  property: 'name',
  variable: 'name',
  'template-variable': 'name',
  deletion: 'name',
};

/** What it does not know is one plain token. */
export function tokenize(code: string, language: string): Token[] {
  if (!lowlight.registered(language)) return [{ text: code, kind: 'plain' }];
  const tokens: Token[] = [];
  const visit = (nodes: ReturnType<typeof lowlight.highlight>['children'], kind: TokenKind) => {
    for (const node of nodes) {
      if (node.type === 'text') tokens.push({ text: node.value, kind });
      if (node.type !== 'element') continue;
      const [name] = (node.properties.className as string[] | undefined) ?? [];
      visit(node.children, KINDS[name?.replace('hljs-', '') ?? ''] ?? kind);
    }
  };
  visit(lowlight.highlight(language, code).children, 'plain');
  return tokens;
}
