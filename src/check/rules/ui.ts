/**
 * UI rules: new UI reuses shared components and design tokens, so hard-coded colors, text-glyph icons, unlabeled icon buttons, and ad-hoc builds of a shared component are mistakes.
 * Project taste stays with reviewers; these rules catch only the mechanical cases.
 */

import type { Document, RawFinding, Rule } from '../types';

const MARKUP = /\.(?:css|scss|sass|less|styl|pcss|tsx|jsx|vue|svelte|astro|html|htm|xaml|cshtml|razor)$/i;
const TEST_PATH = /(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\.[^/]+$/i;
/** @req FR:cli-check/ui.allow */
const ALLOW = 'ui-allow';

/**
 * Rule applies to this file: UI markup or style, not a test.
 * @req FR:cli-check/ui.input
 * @req FR:cli-check/ui.tests
 */
const inScope = (path: string): boolean => MARKUP.test(path) && !TEST_PATH.test(path);

/** Lines of a document, with the line numbers rules report. */
const numbered = (content: string): { line: number; text: string }[] =>
  content.split(/\r?\n/).map((text, i) => ({ line: i + 1, text }));

/** @req FR:cli-check/ui.output */
const finding = (line: number, text: string): RawFinding => ({ line, text: text.trim().slice(0, 100) });

const HEX = /(?<![\w&/#-])(?<!(?:href|to)=\{?["'])(?<!(?:querySelector(?:All)?|closest|matches)\(\s*["'`])(?<!url\()#(?!(?!(\d)\1+(?![\w-]))\d{3,4}(?![\w-]))(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})(?![\w-])/i;
const FUNCTIONAL = /\b(?:rgba?|hsla?)\(\s*[\d.]/i;
const TOKEN_DEFINITION = /^\s*--[\w-]+\s*:/;
/** @req FR:cli-check/ui.color.tokens */
const TOKEN_FILE = /(?:^|\/)(?:tokens?|themes?)(?:\/|\.[^/]+$)|[.-](?:tokens?|theme)\.[^/]+$/i;
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*|<!--)/;

function hardcodedColor({ path, content }: Document): RawFinding[] {
  if (!inScope(path) || TOKEN_FILE.test(path)) {return [];}
  return numbered(content)
    .filter(({ text }) => !text.includes(ALLOW) && !TOKEN_DEFINITION.test(text) && !COMMENT_LINE.test(text) && (HEX.test(text) || FUNCTIONAL.test(text)))
    .map(({ line, text }) => finding(line, text));
}

/** A string or element that holds one arrow, shape, dingbat, symbol, or emoji and nothing else. */
const GLYPH = /(["'`>])\s*[\u00D7\u2190-\u21FF\u25A0-\u25FF\u2600-\u27BF\u2B00-\u2BFF\u{1F300}-\u{1FAFF}]\uFE0F?\s*(["'`<])/u;

function glyphIcon({ path, content }: Document): RawFinding[] {
  if (!inScope(path)) {return [];}
  return numbered(content)
    .filter(({ text }) => !text.includes(ALLOW) && !COMMENT_LINE.test(text) && GLYPH.test(text))
    .map(({ line, text }) => finding(line, text));
}

const BUTTON_START = /<(?:[A-Z]\w*)?Button\b/g;
const LABELED = /\b(?:aria-label|aria-labelledby|title)\s*=/;

/** End index of the tag that starts at `from`, past any quoted text and braces; -1 when it never closes. */
function tagEnd(src: string, from: number): number {
  let depth = 0;
  let quote = '';
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === quote) {quote = '';}
    } else if (c === '"' || c === "'" || (c === '`' && depth > 0)) {quote = c;}
    else if (c === '{') {depth++;}
    else if (c === '}') {depth--;}
    else if (c === '>' && depth === 0) {return i;}
  }
  return -1;
}

/** True when the closest tooltip before `at` is still open. */
function insideTooltip(src: string, at: number): boolean {
  const before = src.slice(0, at);
  const opens = (before.match(/<Tooltip(?![\w])/g) ?? []).length;
  const closes = (before.match(/<\/Tooltip>/g) ?? []).length;
  return opens > closes;
}

function iconButtonLabel({ path, content }: Document): RawFinding[] {
  if (!inScope(path)) {return [];}
  const found: RawFinding[] = [];
  for (const m of content.matchAll(BUTTON_START)) {
    const end = tagEnd(content, m.index);
    if (end < 0 || content[end - 1] !== '/') {continue;}
    const tag = content.slice(m.index, end + 1);
    if (!/(?<![\w-])icon\s*=/.test(tag) || LABELED.test(tag) || tag.includes(ALLOW) || insideTooltip(content, m.index)) {continue;}
    found.push(finding(content.slice(0, m.index).split('\n').length, m[0]));
  }
  return found;
}

/** Path glob to RegExp: `**` crosses folders, `*` and `?` stay in one. */
function globToRegExp(glob: string): RegExp {
  const body = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\/?/g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/\u0000/g, '(?:.*/)?');
  return new RegExp(`^${body}$`);
}

function canonical({ path, content, canonical: entries = [] }: Document): RawFinding[] {
  if (TEST_PATH.test(path)) {return [];}
  const found: RawFinding[] = [];
  for (const entry of entries) {
    if (entry.allow.some((g) => globToRegExp(g).test(path))) {continue;}
    const pattern = new RegExp(entry.pattern);
    for (const { line, text } of numbered(content)) {
      if (!text.includes(ALLOW) && pattern.test(text)) {found.push(finding(line, `Use ${entry.use}: ${text}`));}
    }
  }
  return found;
}

export const UI_RULES: Rule[] = [
  {
    id: 'ui.hardcoded-color',
    description: 'A color comes from a design token, never from a hex, rgb, or hsl literal',
    documents: 'code',
    // @req FR:cli-check/ui.color
    // @req FR:cli-check/ui.color.severity
    defaultSeverity: 'error',
    check: hardcodedColor,
  },
  {
    id: 'ui.glyph-icon',
    description: 'An icon is an icon component, never a text glyph or emoji',
    documents: 'code',
    // @req FR:cli-check/ui.glyph
    check: glyphIcon,
  },
  {
    id: 'ui.icon-button-label',
    description: 'An icon-only button has an accessible name and a tooltip',
    documents: 'code',
    // @req FR:cli-check/ui.icon-label
    check: iconButtonLabel,
  },
  {
    id: 'ui.canonical',
    description: 'A pattern with a shared component uses that component, never an ad-hoc build',
    documents: 'code',
    // @req FR:cli-check/ui.canonical
    // @req FR:cli-check/ui.canonical.message
    check: canonical,
  },
];
