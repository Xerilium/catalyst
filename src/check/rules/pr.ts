/**
 * Pull request rules: the title is the squash-commit subject, so it follows one shape.
 * One rule per defect. Strict by default: a scope is a feature ID unless the repo allows more.
 */

import type { Document, RawFinding, Rule } from '../types.js';

/** @req FR:cli-check/pr-title.format */
export const TYPES = ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert'];

const TITLE = /^([a-z]+)\(([^()\s]+)\):\s+(.+)$/;
const AI_PREFIX = /^\s*(?:\[(?:AI|Catalyst)\]|(?:🤖|⚛️?)\s*\[(?:AI|Catalyst)\])/i;
const EMOJI = /\p{Extended_Pictographic}/u;

const finding = (text: string, title: string): RawFinding => ({ line: 1, text: `${text}${title}`.trim().slice(0, 100) });

/** The parts of a well-formed title, read without any AI prefix so one defect trips one rule. */
function parse(title: string): { scope: string; subject: string } | undefined {
  const m = TITLE.exec(title.trim().replace(AI_PREFIX, '').replace(/^\s+/, ''));
  return m && TYPES.includes(m[1]) ? { scope: m[2], subject: m[3] } : undefined;
}

const onTitle =
  (check: (title: string, doc: Document) => RawFinding[]) =>
  (doc: Document): RawFinding[] =>
    check(doc.content.trim(), doc);

/** @req FR:cli-check/pr-title.format */
const format = onTitle((title) =>
  parse(title) ? [] : [finding('not "type(scope): Subject": ', title)]
);

/** @req FR:cli-check/pr-title.subject */
const subject = onTitle((title) => {
  const parts = parse(title);
  return parts && !/^\p{Lu}/u.test(parts.subject) ? [finding('subject not sentence case: ', parts.subject)] : [];
});

/** @req FR:cli-check/pr-title.clean */
const clean = onTitle((title) => [
  ...(AI_PREFIX.test(title) ? [finding('AI prefix: ', title)] : []),
  ...(EMOJI.test(title) ? [finding('emoji: ', title)] : []),
]);

/**
 * Scope must be a feature ID or a scope the repo allows; skipped when the document lists none.
 * @req FR:cli-check/pr-title.scope
 * @req FR:cli-check/pr-title.scope.strict
 * @req FR:cli-check/pr-title.scope.allow
 */
const scope = onTitle((title, { scopes }) => {
  const parts = parse(title);
  return parts && scopes && !scopes.includes(parts.scope) ? [finding(`scope "${parts.scope}" is not a feature ID`, '')] : [];
});

/** @req FR:cli-check/pr-title.output */
export const PR_RULES: Rule[] = [
  { id: 'pr.title-format', description: 'Pull request title is `type(scope): Subject` with a conventional commit type', documents: 'pull-request', check: format },
  { id: 'pr.title-subject', description: 'Pull request title subject starts with an uppercase letter', documents: 'pull-request', check: subject },
  { id: 'pr.title-clean', description: 'Pull request title carries no emoji and no AI prefix', documents: 'pull-request', check: clean },
  { id: 'pr.title-scope', description: 'Pull request title scope is a feature ID or an allowed scope', documents: 'pull-request', check: scope },
];
