/**
 * Tests for rollout check rules.
 */

import { getRule, RULES } from '../../../src/check/registry';
import type { Document } from '../../../src/check/types';

const rule = getRule('rollout.merge');
const TODAY = '2026-12-17';

const rollout = (frontmatter: string, extra: Partial<Document> = {}): Document => ({
  path: '.xe/rollouts/rollout-x.md',
  content: `---\nfeatures: [a]\n${frontmatter}---\n\n# Rollout: x\n\n- [x] done\n`,
  pullRequestReady: true,
  today: TODAY,
  ...extra,
});

describe('rollout.merge', () => {
  // @req FR:cli-check/rollout.merge
  // @req FR:cli-check/rollout.merge.message
  it('flags a rollout when the pull request is ready', () => {
    expect(rule?.check(rollout(''))).toEqual([{ line: 1, text: 'Remove the rollout file before merging' }]);
  });

  // @req FR:cli-check/rollout.merge
  it('flags a rollout with open tasks too', () => {
    const doc = rollout('', { content: '# Rollout: x\n\n- [ ] still open\n' });
    expect(rule?.check(doc)).toHaveLength(1);
  });

  // @req FR:cli-check/rollout.merge.draft
  it('does not flag a rollout when the pull request is not ready', () => {
    expect(rule?.check(rollout('', { pullRequestReady: false }))).toEqual([]);
    expect(rule?.check(rollout('', { pullRequestReady: undefined }))).toEqual([]);
  });

  // @req FR:cli-check/rollout.merge.keep
  it('does not flag a rollout kept through today or later', () => {
    expect(rule?.check(rollout(`keep_until: ${TODAY}\n`))).toEqual([]);
    expect(rule?.check(rollout('keep_until: 2027-01-31\n'))).toEqual([]);
    expect(rule?.check(rollout("keep_until: '2027-01-31'\n"))).toEqual([]);
  });

  // @req FR:cli-check/rollout.merge.keep
  it('flags a rollout whose keep_until date has passed', () => {
    expect(rule?.check(rollout('keep_until: 2026-12-16\n'))).toEqual([
      { line: 1, text: 'Remove the rollout file before merging' },
    ]);
  });

  // @req FR:cli-check/rollout.merge.keep
  it('ignores keep_until outside the frontmatter', () => {
    const doc = rollout('', { content: '# Rollout: x\n\nkeep_until: 2099-01-01\n' });
    expect(rule?.check(doc)).toHaveLength(1);
  });

  // @req FR:cli-check/rollout.merge.invalid
  it('flags an invalid keep_until on its line, even when the pull request is not ready', () => {
    for (const value of ['2027-02-30', 'next week', '2027-1-5', '']) {
      const doc = rollout(`keep_until: ${value}\n`, { pullRequestReady: false });
      expect(rule?.check(doc)).toEqual([{ line: 3, text: `keep_until "${value}" is not a real YYYY-MM-DD date` }]);
    }
  });

  // @req FR:cli-check/rollout.merge.invalid
  it('flags both an invalid keep_until and the rollout when the pull request is ready', () => {
    expect(rule?.check(rollout('keep_until: soon\n')).map((f) => f.line)).toEqual([1, 3]);
  });

  // @req FR:cli-check/rollout.merge.severity
  it('declares error as its default severity', () => {
    expect(rule?.defaultSeverity).toBe('error');
  });

  // @req FR:cli-check/rollout.merge
  it('replaces rollout.committed', () => {
    expect(RULES.map((r) => r.id)).not.toContain('rollout.committed');
  });
});
