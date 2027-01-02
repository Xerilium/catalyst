/**
 * Code rules: an `@req` link belongs on the lowest block it covers, so a link in a file's opening comment is a mistake unless that comment sits directly on a declaration.
 * One rule per comment family, so a repo can fail on the reliable one and only warn on the looser one.
 */

import type { Document, RawFinding, Rule } from '../types.js';

const REQ_TAG = /@req\b/;

const SLASH_DECLARATION =
  /^(?:(?:export|default|declare|abstract|async)\s+)*(?:function|class|interface|type|enum|namespace|const|let|var|struct|record|func|fn|trait|impl)\b|^(?:public|private|protected|internal|pub|static|sealed|final|override)\b/;
const OTHER_DECLARATION = /^(?:async\s+)?(?:def|class|function|filter|module|create|defun|defn|sub|proc|local\s+function)\b|^[A-Za-z_][\w-]*\s*\(\)/i;

interface Family {
  /** Comment syntaxes the family reads: a line marker, or a block with its closing marker. */
  markers: { open: string; close?: string }[];
  declaration: RegExp;
  /** Line is a decorator or attribute that belongs to the declaration below it. */
  decorator: RegExp;
}

/** Any language with `//` or `/* *\/` comments. */
const SLASH: Family = {
  markers: [{ open: '//' }, { open: '/*', close: '*/' }],
  declaration: SLASH_DECLARATION,
  decorator: /^(?:@|\[)/,
};

/** Every other comment syntax: `#`, `--`, `;`, `%`, `<# #>`, and `<!-- -->`. */
const OTHER: Family = {
  markers: [{ open: '<#', close: '#>' }, { open: '<!--', close: '-->' }, { open: '#' }, { open: '--' }, { open: ';' }, { open: '%' }],
  declaration: OTHER_DECLARATION,
  decorator: /^@/,
};

/** Comment starting at `lines[i]`: its last line index, or undefined when `lines[i]` is code or a comment the family does not read. */
function commentEnd(lines: string[], i: number, family: Family): number | undefined {
  const line = lines[i].trim();
  const marker = family.markers.find((m) => line.startsWith(m.open));
  if (!marker) {return undefined;}
  let end = i;
  if (marker.close) {
    while (end < lines.length && !lines[end].includes(marker.close)) {end++;}
    return Math.min(end, lines.length - 1);
  }
  while (end + 1 < lines.length && lines[end + 1].trim().startsWith(marker.open)) {end++;}
  return end;
}

/** True when the line after a comment, past any decorators, starts a declaration. */
function sitsOnDeclaration(lines: string[], after: number, family: Family): boolean {
  let i = after + 1;
  while (i < lines.length && family.decorator.test(lines[i].trim())) {i++;}
  return i < lines.length && family.declaration.test(lines[i].trim());
}

/** `@req` links in the file's opening comments that do not sit on a declaration. */
function fileTopLinks({ content }: Document, family: Family): RawFinding[] {
  const lines = content.split(/\r?\n/);
  const found: RawFinding[] = [];
  let i = lines[0]?.startsWith('#!') ? 1 : 0;
  while (i < lines.length) {
    if (lines[i].trim() === '') {i++; continue;}
    const end = commentEnd(lines, i, family);
    if (end === undefined) {break;}
    if (!sitsOnDeclaration(lines, end, family)) {
      for (let n = i; n <= end; n++) {
        if (REQ_TAG.test(lines[n])) {found.push({ line: n + 1, text: lines[n].trim().slice(0, 100) });}
      }
    }
    i = end + 1;
  }
  return found;
}

export const CODE_RULES: Rule[] = [
  {
    id: 'code.req-file-top',
    description: 'An @req link goes on the lowest block it covers, never in the opening comment of a file',
    documents: 'code',
    // @req FR:cli-check/code.req-file-top
    // @req FR:cli-check/code.req-file-top.entity
    // @req FR:cli-check/code.output
    check: (doc) => fileTopLinks(doc, SLASH),
  },
  {
    id: 'code.req-file-top-other',
    description: 'An @req link goes on the lowest block it covers, never in the opening comment of a file (every other comment syntax)',
    documents: 'code',
    // @req FR:cli-check/code.req-file-top-other
    // @req FR:cli-check/code.req-file-top-other.entity
    // @req FR:cli-check/code.output
    check: (doc) => fileTopLinks(doc, OTHER),
  },
];
