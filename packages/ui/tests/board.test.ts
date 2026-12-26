import { describe, expect, it } from 'vitest';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { applyMarks, latestCount, LATEST, NONE, PULLS, filteredLinks, footerColumns, groupRows, isOpen, latestTip, ownOpen, rowsShown, milestoneChips, milestoneMenu, needsMeCount, repoChips, rowKey, visible } from '../src/board';

const row = (n: number, over: Partial<QueueRow> & { ms?: { name: string; dueOn?: string }; latest?: boolean } = {}): QueueRow => {
  const { ms, latest, ...rest } = over;
  return { url: `https://github.com/a/r/pull/${n}`, repo: 'a/r', number: n, title: `T${n}`, action: 'review', reason: '', minutes: 1, collection: 'P', group: 'review', detail: { subject: `S${n}`, milestone: ms, latest }, ...rest };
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
    for (const id of ['approval', 'decision', 'review', 'live'] as const) expect(isOpen({}, id)).toBe(true);
    expect(isOpen({}, 'paused')).toBe(false);
    // Queued for AI starts collapsed in both layouts; an owner's choice is still kept. @req FR:reactor/board-page/keep.defaults.queued
    expect(isOpen({}, 'pending')).toBe(false);
    expect(isOpen({}, 'pending', 'layered')).toBe(false);
    expect(isOpen({ pending: true }, 'pending')).toBe(true);
    expect(isOpen({ review: false, paused: true }, 'review')).toBe(false);
    expect(isOpen({ paused: true }, 'paused')).toBe(true);
  });
  /**
   * @req FR:reactor/board-page/keep.defaults.top
   * @req FR:reactor/board-page/keep.defaults.sub
   * @req FR:reactor/board-page/keep.owner.only
   */
  it('opens each sub-group by default in Layered, keeps the top-level defaults, and the owner choice wins', () => {
    expect(isOpen({}, 'paused', 'layered')).toBe(true);
    expect(isOpen({}, 'waiting', 'layered')).toBe(true);
    expect(isOpen({}, 'grp-paused', 'layered')).toBe(false);
    expect(isOpen({}, 'fit', 'layered')).toBe(false);
    expect(isOpen({}, 'decision', 'layered')).toBe(true);
    expect(isOpen({}, 'paused', 'flat')).toBe(false);
    expect(isOpen({ paused: false }, 'paused', 'layered')).toBe(false);
    expect(isOpen({ paused: true }, 'paused', 'flat')).toBe(true);
    expect(rowsShown({}, 'paused', 'layered')).toBe(false);
    expect(rowsShown({ 'grp-paused': true }, 'paused', 'layered')).toBe(true);
  });
  // @req FR:reactor/board-page/keep.owner.migrate
  it('drops the open states an older build wrote as defaults, and keeps the owner choices', () => {
    expect(ownOpen({ paused: false, autopilot: false, live: false, review: true, 'grp-paused': true, 'grp-waiting': false })).toEqual({ live: false, 'grp-paused': true });
    expect(ownOpen({})).toEqual({});
  });

  // @req FR:reactor/board-page/filter.search
  it('searches number, title, repo, feature, and subject', () => {
    const rows = [row(12, { title: 'Fix login' }), row(34, { repo: 'x/y', title: 'Other' })];
    expect(visible(rows, { ...none, search: '#12' })).toHaveLength(1);
    expect(visible(rows, { ...none, search: 'LOGIN' })).toHaveLength(1);
    expect(visible(rows, { ...none, search: 'y' }).map((r) => r.number)).toEqual([34]);
    // The type prefix of a title is not searchable, and nor is the owner of a repo.
    const t = [row(7, { title: 'docs(core): Tidy' })];
    expect(visible(t, { ...none, search: 'docs' })).toHaveLength(0);
    expect(visible(t, { ...none, search: 'tidy' })).toHaveLength(1);
    expect(visible(rows, { ...none, search: 'x/' })).toHaveLength(0);
    const f = [row(5, { title: 'x' })];
    f[0]!.detail = { subject: 'Wire shell', feature: 'reactor/app' };
    expect(visible(f, { ...none, search: 'reactor/app' })).toHaveLength(1);
    expect(visible(f, { ...none, search: 'wire' })).toHaveLength(1);
  });
  // @req FR:reactor/board-page/filter.combine
  it('combines repo, milestone, and search with AND, and milestones with OR', () => {
    const rows = [row(1, { ms: { name: 'v1' } }), row(2, { ms: { name: 'v2' } }), row(3), row(4, { repo: 'x/y', ms: { name: 'v1' } })];
    expect(visible(rows, { repos: ['a/r'], milestones: ['v1', 'v2'], search: '' }).map((r) => r.number)).toEqual([1, 2]);
    expect(visible(rows, { repos: ['a/r'], milestones: [NONE], search: '' }).map((r) => r.number)).toEqual([3]);
    expect(visible(rows, { repos: ['a/r'], milestones: ['v1', NONE], search: '3' }).map((r) => r.number)).toEqual([3]);
  });
  // @req FR:reactor/board-page/open.groups.snoozed.hold
  it('moves a snoozed row out of its group at once, only to Snoozed, and brings it back once the snooze ends', () => {
    const now = Date.parse('2026-12-17T12:00:00Z');
    const rows = [row(1), row(2)];
    const snooze = (until?: string) => ({ 'a/r#1': { kind: 'snooze' as const, ...(until ? { until } : {}) } });
    expect(applyMarks(rows, snooze(), {}, {}, now).map((r) => r.group)).toEqual(['snoozed', 'review']);
    expect(applyMarks(rows, snooze('2026-12-20T09:00:00Z'), {}, {}, now)[0]!.detail?.snoozedUntil).toBe('2026-12-20T09:00:00Z');
    expect(applyMarks(rows, snooze('2026-12-17T11:00:00Z'), {}, {}, now).map((r) => r.group)).toEqual(['review', 'review']);
  });

  // @req FR:reactor/board-page/filter.milestone.latest
  it('selects the rows marked latest', () => {
    expect(visible([row(1, { latest: true }), row(2)], { ...none, milestones: [LATEST] }).map((r) => r.number)).toEqual([1]);
  });

  // @req FR:reactor/board-page/filter.milestone.latest.count
  it('counts Latest under the repo, search, and Needs me filters', () => {
    const rows = [row(1, { latest: true }), row(2, { latest: true, group: 'fit' }), row(3, { latest: true, repo: 'b/x' }), row(4)];
    expect(latestCount(rows, none)).toBe(3);
    expect(latestCount(rows, none, true)).toBe(2);
    expect(latestCount(rows, { ...none, repos: ['b/x'] })).toBe(1);
    expect(latestCount(rows, { ...none, repos: ['b/x'] }, true)).toBe(1);
  });

  /**
   * @req FR:reactor/board-page/filter.repo.group
   * @req FR:reactor/board-page/filter.repo.sort
   * @req FR:reactor/board-page/filter.counts
   * @req FR:reactor/board-page/filter.counts.order
   * @req FR:reactor/board-page/filter.counts.zero
   */
  it('groups repo chips by collection, sorts by unfiltered count, counts under the other filters', () => {
    const rows = [row(1), row(2), row(3, { repo: 'a/s' }), row(4, { repo: 'b/t', collection: 'Q' }), row(5, { repo: 'a/s', ms: { name: 'v1' } })];
    const sel = { repos: [], milestones: [NONE], search: '' };
    const c = repoChips(rows, sel);
    expect(c.map((x) => x.name)).toEqual(['P', 'Q']);
    expect(c[0]!.chips.map((x) => [x.repo, x.count])).toEqual([['a/r', 2], ['a/s', 1]]);
    const z = repoChips(rows, { ...sel, milestones: ['v1'] });
    expect(z[0]!.chips.map((x) => [x.repo, x.count])).toEqual([['a/r', 0], ['a/s', 1]]);
    expect(z[1]!.chips.map((x) => [x.repo, x.count])).toEqual([['b/t', 0]]);
  });
  it('counts a chip with its own repo selection ignored', () => {
    const rows = [row(1), row(2, { repo: 'a/s' })];
    expect(repoChips(rows, { repos: ['a/r'], milestones: [], search: '' })[0]!.chips.map((x) => x.count)).toEqual([1, 1]);
  });

  // @req FR:reactor/board-page/filter.milestone.sort
  it('sorts the rail chips in the one comparator order, with None last', () => {
    const rows = [row(1, { ms: { name: 'v2' } }), row(2, { ms: { name: 'v1' } }), row(3, { ms: { name: 'P10' } }), row(4, { ms: { name: 'P2' } }), row(5)];
    expect(milestoneChips(rows, none).map((m) => m.key)).toEqual(['v1', 'v2', 'P2', 'P10', NONE]);
  });
  it('counts milestones under the repo and search filters but not the milestone filter', () => {
    const rows = [row(1, { ms: { name: 'v1' } }), row(2, { ms: { name: 'v1' } }), row(3, { repo: 'x/y', ms: { name: 'v2' } })];
    const m = milestoneChips(rows, { repos: ['a/r'], milestones: ['v1'], search: '' });
    expect(m.find((x) => x.key === 'v1')!.count).toBe(2);
    expect(m.find((x) => x.key === 'v2')!.count).toBe(0);
  });

  // @req FR:reactor/board-page/filter.milestone.name
  it('treats one milestone name in many repos as one chip, with each repo emoji and the earliest due date', () => {
    const rows = [
      row(1, { ms: { name: 'v1', dueOn: '2026-12-31' } }), row(2, { repo: 'x/y', ms: { name: 'v1', dueOn: '2026-12-01' } }), row(3, { repo: 'x/y', ms: { name: 'v1' } }),
    ];
    rows[1]!.detail!.emoji = '🧊';
    const m = milestoneChips(rows, none);
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ key: 'v1', count: 3, dueOn: '2026-12-01' });
    expect(m[0]!.repos.map((r) => r.repo)).toEqual(['a/r', 'x/y']);
    expect(m[0]!.repos[1]!.emoji).toBe('🧊');
    expect(visible(rows, { ...none, milestones: ['v1'] })).toHaveLength(3);
  });
  // @req FR:reactor/board-page/filter.milestone.menu.sort
  it('sorts by repo alias A to Z, then version oldest first, then names that are no version in natural order, and None last', () => {
    const rows = [
      row(1, { repo: 'a/catalyst', ms: { name: 'v0.4.3' } }), row(2, { repo: 'a/catalyst', ms: { name: 'v0.6' } }), row(3, { repo: 'a/catalyst', ms: { name: 'v0.5' } }),
      row(4, { repo: 'a/catalyst', ms: { name: 'v0.5.1' } }), row(5, { repo: 'a/catalyst', ms: { name: 'v0.4.4' } }), row(6, { repo: 'a/arc', ms: { name: 'v0.1' } }),
      row(7, { repo: 'a/arc', ms: { name: 'v0.2' } }), row(8, { repo: 'a/api', ms: { name: 'Support plans' } }), row(9, { repo: 'a/arc', ms: { name: 'Backlog' } }), row(10, { repo: 'a/fh', ms: { name: '0.11' } }), row(11),
    ];
    const order = milestoneMenu(milestoneChips(rows, none)).map((m) => m.key);
    expect(order).toEqual(['Support plans', 'v0.1', 'v0.2', 'Backlog', 'v0.4.3', 'v0.4.4', 'v0.5', 'v0.5.1', 'v0.6', '0.11', NONE]);
    expect(milestoneChips(rows, none).map((m) => m.key)).toEqual(order);
  });
  // @req FR:reactor/board-page/filter.milestone.latest.tip
  it('lists the latest milestone of each repo for the tip', () => {
    const rows = [row(1, { ms: { name: 'v1', dueOn: '2026-12-01T00:00:00Z' }, latest: true }), row(2)];
    expect(latestTip(rows)).toEqual(['r v1 (2026-12-01)']);
  });
  // @req FR:reactor/board-page/filter.repo.order
  // @req FR:reactor/board-page/filter.repo.emoji
  it('orders the containers as the queue lists the collections and carries the row emoji', () => {
    const rows = [row(1), row(2), row(3, { repo: 'b/t', collection: 'Q' })];
    rows[2]!.detail!.emoji = '🧊';
    const c = repoChips(rows, none, ['Q', 'P']);
    expect(c.map((x) => x.name)).toEqual(['Q', 'P']);
    expect(c[0]!.chips[0]!.emoji).toBe('🧊');
  });
});

describe('board parity logic', () => {
  // @req FR:reactor/board-page/filter.needs.groups
  it('keeps only the six Needs me groups while the toggle is on, and counts their rows', () => {
    const rows = [row(1, { group: 'approval' }), row(2, { group: 'paused' }), row(3, { group: 'autopilot' }), row(4, { group: 'pending' }), row(5, { group: 'waiting' }), row(6, { group: 'pending' })];
    expect(groupRows(rows, true).map((g) => g.id)).toEqual(['approval', 'autopilot']);
    expect(groupRows(rows).map((g) => g.id)).toEqual(['pending', 'approval', 'autopilot', 'paused', 'waiting']);
    expect(needsMeCount(rows)).toBe(2);
  });
  // @req FR:reactor/board-page/filter.repo.ties
  it('breaks equal repo counts by the first repos of the policy, an unlisted repo first, then by name', () => {
    const rows = [row(1, { repo: 'o/alpha' }), row(2, { repo: 'o/beta' }), row(3, { repo: 'o/gamma' })];
    const names = (first: string[]) => repoChips(rows, none, [], first)[0]!.chips.map((c) => c.repo);
    expect(names([])).toEqual(['o/alpha', 'o/beta', 'o/gamma']);
    expect(names(['gamma', 'beta'])).toEqual(['o/alpha', 'o/gamma', 'o/beta']);
  });
  /**
   * @req FR:reactor/board-page/filter.scope.flyout
   * @req FR:reactor/board-page/filter.scope.flyout
   * @req FR:reactor/board-page/filter.scope.flyout
   * @req FR:reactor/board-page/filter.scope.flyout
   */
  it('lists repo names by collection, alphabetical, linked to the open PR list, wide above 8 repos', () => {
    const rows = [row(1, { repo: 'o/zed', collection: 'B' }), row(2, { repo: 'o/Alpha', collection: 'A' }), row(3, { repo: 'o/beta', collection: 'A' }), ...Array.from({ length: 9 }, (_, i) => row(10 + i, { repo: `o/many${i}`, collection: 'W' }))];
    const cols = footerColumns(rows, ['A', 'B', 'W']);
    expect(cols.map((c) => c.name)).toEqual(['A', 'B', 'W']);
    expect(cols[0]!.repos.map((r) => r.name)).toEqual(['Alpha', 'beta']);
    expect(cols[0]!.repos[0]!.url).toBe('https://github.com/o/Alpha/pulls');
    expect(cols.map((c) => c.wide)).toEqual([false, false, true]);
  });
  // @req FR:reactor/board-page/filter.scope.flyout
  it('links each filtered repo, narrowed to the selected milestone or to none', () => {
    const rows = [row(1, { ms: { name: 'v1' } }), row(2, { repo: 'x/y' }), row(3, { repo: 'x/y', ms: { name: 'v1' } })];
    expect(filteredLinks(rows, none)).toEqual([]);
    expect(filteredLinks(rows, { ...none, repos: ['a/r'] }).map((l) => [l.name, l.ms, l.url])).toEqual([['r', undefined, 'https://github.com/a/r/pulls']]);
    const ms = filteredLinks(rows, { ...none, milestones: ['v1', NONE] });
    expect(ms.map((l) => [l.name, l.ms])).toEqual([['r', 'v1'], ['y', 'none'], ['y', 'v1']]);
    expect(PULLS('a/r', 'v1')).toBe('https://github.com/a/r/pulls?q=' + encodeURIComponent('is:pr is:open milestone:"v1"'));
    expect(PULLS('a/r', NONE)).toBe('https://github.com/a/r/pulls?q=' + encodeURIComponent('is:pr is:open no:milestone'));
  });
});

// @req FR:reactor/board-page/filter.milestone.menu.sort
describe('the order of a repo alias and a milestone', () => {
  it('puts the next release first inside an alias, and lists the Start Focus pairs the same way', async () => {
    const { compareAliasMilestone } = await import('../src/board');
    const list = [{ alias: 'catalyst', milestone: 'v0.6' }, { alias: 'arc', milestone: 'v0.2' }, { alias: 'catalyst', milestone: 'v0.4.3' }, { alias: 'arc', milestone: 'v0.1' }, { alias: 'catalyst', milestone: 'Stretch' }];
    expect([...list].sort(compareAliasMilestone).map((x) => `${x.alias} ${x.milestone}`)).toEqual(['arc v0.1', 'arc v0.2', 'catalyst v0.4.3', 'catalyst v0.6', 'catalyst Stretch']);
  });
});
