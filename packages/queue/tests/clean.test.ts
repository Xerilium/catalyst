import { describe, expect, it } from 'vitest';
import type { GroupId, QueueRow } from '../src/schema';
import { cleanText } from '../src/clean';
import { targetedTask, labelsOf, unblocksOf } from '../src/valid';

const row = (n: number, group: GroupId | 'sweep', detail: Partial<NonNullable<QueueRow['detail']>> = {}, o: Partial<QueueRow> = {}): QueueRow => ({
  url: `https://github.com/a/r/pull/${n}`, repo: 'a/r', number: n, title: `PR ${n}`, action: 'sweep', reason: '', minutes: 1, collection: 'c', group: group as GroupId, ...o, detail: { subject: `PR ${n}`, ...detail },
});

// @req FR:reactor/decisions/text.clean
describe('cleanText', () => {
  it('removes emoji, shortcodes, bot tags, and markdown', () => {
    expect(cleanText('🤖 [Claude] Fixed in `079c098`. **Purpose** is :tada: now clear ✅')).toBe('Fixed in 079c098. Purpose is now clear');
    expect(cleanText('See [the docs](https://x.y) now')).toBe('See the docs now');
  });
});

// @req FR:reactor/sweep-driver/auto.resolve.pass
describe('the targeted pass', () => {
  it('carries the exact blockers and tells the AI to decide by itself', () => {
    const r = row(57, 'sweep', { blockers: { threads: { count: 2, snippet: '🤖 [Claude] The description contradicts this diff' }, changes: ['Roland'], checks: [{ name: 'build', state: 'fail' }] } });
    const task = targetedTask(r, 'API 57');
    expect(task).toMatch(/2 open threads/);
    expect(task).toMatch(/The description contradicts this diff/);
    expect(task).not.toMatch(/\[Claude\]|🤖/);
    expect(task).toMatch(/Roland/);
    expect(task).toMatch(/Failing check: build/);
    expect(task).toMatch(/Decide and fix each one yourself/);
    expect(task).toMatch(/REACTOR-QUESTION/);
    expect(task).toMatch(/under 120 words/);
  });
});

// @req FR:reactor/queue/rows.labels.colors
describe('labels and unblocks of a row', () => {
  it('gives the labels with their colors, skipping the ones the board reads itself', () => {
    expect(labelsOf(['bug', 'Needs: Attention'], { bug: 'd73a4a' })).toEqual([{ name: 'bug', color: 'd73a4a' }]);
  });
  it('lists the PRs that are stacked on this one', () => {
    const all = [row(1, 'review'), row(2, 'review', { stackedOn: 'a/r#1' }, { title: 'Second' }), row(3, 'review')];
    expect(unblocksOf(all[0]!, all)).toEqual([{ repo: 'a/r', number: 2, num: 2, title: 'Second' }]);
    expect(unblocksOf(all[2]!, all)).toEqual([]);
  });
});
