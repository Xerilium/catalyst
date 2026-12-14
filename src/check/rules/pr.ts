/**
 * Pull request rules: the title is the squash-commit subject, so it follows one shape.
 * Strict by design: a scope is a feature ID, never a free-form area name.
 */

import type { Document, RawFinding, Rule } from '../types';

/** @req FR:cli-check/pr-title.format */
export const TYPES = ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert'];

const TITLE = /^([a-z]+)\(([^()\s]+)\):\s+(.+)$/;
const AI_PREFIX = /^\s*(?:\[(?:AI|Catalyst)\]|(?:🤖|⚛️?)\s*\[(?:AI|Catalyst)\])/i;
const EMOJI = /\p{Extended_Pictographic}/u;

const finding = (text: string): RawFinding => ({ line: 1, text: text.trim().slice(0, 100) });

/** Findings for one pull request title; empty when it is clean. */
function checkTitle({ content, features }: Document): RawFinding[] {
  const title = content.trim();
  const found: RawFinding[] = [];
  // @req FR:cli-check/pr-title.clean
  if (AI_PREFIX.test(title)) {found.push(finding(`AI prefix: ${title}`));}
  if (EMOJI.test(title)) {found.push(finding(`emoji: ${title}`));}
  const m = TITLE.exec(title.replace(AI_PREFIX, '').replace(/^\s+/, ''));
  if (!m || !TYPES.includes(m[1])) {
    // @req FR:cli-check/pr-title.format
    found.push(finding(`not "type(scope): Subject": ${title}`));
    return found;
  }
  const [, , scope, subject] = m;
  // @req FR:cli-check/pr-title.scope
  // @req FR:cli-check/pr-title.scope.strict
  if (features && !features.includes(scope)) {found.push(finding(`scope "${scope}" is not a feature ID`));}
  // @req FR:cli-check/pr-title.subject
  if (!/^\p{Lu}/u.test(subject)) {found.push(finding(`subject not sentence case: ${subject}`));}
  return found;
}

/** @req FR:cli-check/pr-title.output */
export const PR_RULES: Rule[] = [
  {
    id: 'pr.title',
    description: 'Pull request title is `type(scope): Subject` with a feature ID scope, no emoji, no AI prefix',
    documents: 'pull-request',
    check: checkTitle,
  },
];
