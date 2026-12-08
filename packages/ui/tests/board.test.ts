import { describe, expect, it } from 'vitest';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { LATEST, NONE, groupRows, isOpen, milestoneChips, repoChips, rowKey, visible } from '../src/board';

const row = (n: number, over: Partial<QueueRow> & { ms?: { name: string; dueOn?: string }; latest?: boolean } = {}): QueueRow => {
  const { ms, latest, ...rest } = over;
  return { url: `https://github.com/a/r/pull/${n}`, repo: 'a/r', number: n, title: `T${n}`, action: 'review', reason: '', minutes: 1, project: 'P', group: 'review', detail: { subject: `S${n}`, milestone: ms, latest }, ...rest };
};
const none = { repos: [], milestones: [], search: '' };

describe('board logic', () => {
  // @req FR:reactor/board-page/act.select
  it('keys a row as owner/repo#n', () => expect(rowKey(row(7))).toBe('a/r#7'));

  // @req FR:reactor/board-page/open.groups
  it('groups rows in group order and drops empty groups', () => {
    const g = groupRows([row(1, { group: 'live' }), row(2, { group: 'approval' }), row(3, { group: 'live' })]);
    expect(g.map((x) => [x.id, x.rows.length])).toEqual([['approval', 1], ['live', 2]]);
  });
  it('puts a row with no group in Does not fit', () => {
    expect(groupRows([row(1, { group: undefined })]).map((x) => x.id)).toEqual(['fit']);
  });

  // @req FR:reactor/board-page/keep.defaults
  // @req FR:reactor/board-page/keep.owner
  it('opens approval, decision, review, and live by default; the saved choice wins', () => {
    for (const id of ['approval', 'decision', 'review', 'live'] as const) expect(isOpen({}, id, false)).toBe(true);
    expect(isOpen({}, 'paused', false)).toBe(false);
    expect(isOpen({ review: false, paused: true }, 'review', false)).toBe(false);
    expect(isOpen({ paused: true }, 'paused', false)).toBe(true);
  });
  // @req FR:reactor/board-page/filter.milestone.expand
  it('opens every group while a milestone is selected', () => expect(isOpen({ review: false }, 'review', true)).toBe(true));

  // @req FR:reactor/board-page/filter.search
  it('searches number, title, and repo', () => {
    const rows = [row(12, { title: 'Fix login' }), row(34, { repo: 'x/y', title: 'Other' })];
    expect(visible(rows, { ...none, search: '#12' })).toHaveLength(1);
    expect(visible(rows, { ...none, search: 'LOGIN' })).toHaveLength(1);
    expect(visible(rows, { ...none, search: 'x/y' }).map((r) => r.number)).toEqual([34]);
  });
  // @req FR:reactor/board-page/filter.combine
  it('combines repo, milestone, and search with AND, and milestones with OR', () => {
    const rows = [row(1, { ms: { name: 'v1' } }), row(2, { ms: { name: 'v2' } }), row(3), row(4, { repo: 'x/y', ms: { name: 'v1' } })];
    expect(visible(rows, { repos: ['a/r'], milestones: ['a/r|v1', 'a/r|v2'], search: '' }).map((r) => r.number)).toEqual([1, 2]);
    expect(visible(rows, { repos: ['a/r'], milestones: [NONE], search: '' }).map((r) => r.number)).toEqual([3]);
    expect(visible(rows, { repos: ['a/r'], milestones: ['a/r|v1', NONE], search: '3' }).map((r) => r.number)).toEqual([3]);
  });
  // @req FR:reactor/board-page/filter.milestone.latest
  it('selects the rows marked latest', () => {
    expect(visible([row(1, { latest: true }), row(2)], { ...none, milestones: [LATEST] }).map((r) => r.number)).toEqual([1]);
  });

  // @req FR:reactor/board-page/filter.repo.group
  // @req FR:reactor/board-page/filter.repo.sort
  // @req FR:reactor/board-page/filter.counts
  // @req FR:reactor/board-page/filter.counts.order
  // @req FR:reactor/board-page/filter.counts.zero
  it('groups repo chips by project, sorts by unfiltered count, counts under the other filters', () => {
    const rows = [row(1), row(2), row(3, { repo: 'a/s' }), row(4, { repo: 'b/t', project: 'Q' }), row(5, { repo: 'a/s', ms: { name: 'v1' } })];
    const sel = { repos: [], milestones: [NONE], search: '' };
    const c = repoChips(rows, sel);
    expect(c.map((x) => x.name)).toEqual(['P', 'Q']);
    expect(c[0]!.chips.map((x) => [x.repo, x.count])).toEqual([['a/r', 2], ['a/s', 1]]);
    const z = repoChips(rows, { ...sel, milestones: ['a/s|v1'] });
    expect(z[0]!.chips.map((x) => [x.repo, x.count])).toEqual([['a/r', 0], ['a/s', 1]]);
    expect(z[1]!.chips.map((x) => [x.repo, x.count])).toEqual([['b/t', 0]]);
  });
  it('counts a chip with its own repo selection ignored', () => {
    const rows = [row(1), row(2, { repo: 'a/s' })];
    expect(repoChips(rows, { repos: ['a/r'], milestones: [], search: '' })[0]!.chips.map((x) => x.count)).toEqual([1, 1]);
  });

  // @req FR:reactor/board-page/filter.milestone.sort
  it('sorts milestones by earliest due date, undated by count, and None last', () => {
    const rows = [
      row(1, { ms: { name: 'late', dueOn: '2026-12-31' } }), row(2, { ms: { name: 'soon', dueOn: '2026-12-01' } }),
      row(3, { ms: { name: 'u1' } }), row(4, { ms: { name: 'u2' } }), row(5, { ms: { name: 'u2' } }), row(6),
    ];
    expect(milestoneChips(rows, none).map((m) => m.key)).toEqual(['a/r|soon', 'a/r|late', 'a/r|u2', 'a/r|u1', NONE]);
  });
  it('counts milestones under the repo and search filters but not the milestone filter', () => {
    const rows = [row(1, { ms: { name: 'v1' } }), row(2, { ms: { name: 'v1' } }), row(3, { repo: 'x/y', ms: { name: 'v1' } })];
    const m = milestoneChips(rows, { repos: ['a/r'], milestones: ['a/r|v1'], search: '' });
    expect(m.find((x) => x.key === 'a/r|v1')!.count).toBe(2);
    expect(m.find((x) => x.key === 'x/y|v1')!.count).toBe(0);
  });
});
