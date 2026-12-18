/**
 * Rollout rules: a rollout may be committed on a pull request branch, but it must not reach the default branch.
 * The loader hands rules only git-tracked rollouts, never `rollout-blueprint.md`, with the pull request state and today's date attached.
 */

import type { RawFinding, Rule } from '../types';

const MESSAGE = 'Remove the rollout file before merging';

/** The `keep_until` value and its 1-based line, when the frontmatter has one. */
function readKeepUntil(content: string): { value: string; line: number } | undefined {
  const lines = content.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') {return undefined;}
  for (let i = 1; i < lines.length && lines[i].trim() !== '---'; i++) {
    const m = /^keep_until:(.*)$/.exec(lines[i]);
    if (m) {return { value: m[1].trim().replace(/^(['"])(.*)\1$/, '$2'), line: i + 1 };}
  }
  return undefined;
}

/** True when `value` is a real calendar date written `YYYY-MM-DD`. */
function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {return false;}
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * @req FR:cli-check/rollout.merge
 * @req FR:cli-check/rollout.merge.draft
 * @req FR:cli-check/rollout.merge.keep
 * @req FR:cli-check/rollout.merge.invalid
 * @req FR:cli-check/rollout.merge.message
 */
function checkMerge({ content, pullRequestReady, today }: { content: string; pullRequestReady?: boolean; today?: string }): RawFinding[] {
  const findings: RawFinding[] = [];
  const keep = readKeepUntil(content);
  const valid = keep !== undefined && isDate(keep.value);
  if (keep && !valid) {
    findings.push({ line: keep.line, text: `keep_until "${keep.value}" is not a real YYYY-MM-DD date` });
  }
  // ISO dates compare correctly as strings.
  const kept = valid && today !== undefined && keep.value >= today;
  if (pullRequestReady === true && !kept) {
    findings.unshift({ line: 1, text: MESSAGE });
  }
  return findings;
}

export const ROLLOUT_RULES: Rule[] = [
  {
    id: 'rollout.merge',
    description: 'A rollout plan is removed before its pull request merges',
    documents: 'rollout',
    // @req FR:cli-check/rollout.merge.severity
    defaultSeverity: 'error',
    check: checkMerge,
  },
];
