import { describe, expect, it } from 'vitest';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { counted, groupRows, visible, repoChips, milestoneChips, latestCount, type Sel } from '../src/board';
import { collectionTiles, countText, needsCount } from '../src/rail';

const row = (repo: string, number: number, group: string, collection: string, extra: Partial<QueueRow> = {}): QueueRow => ({ repo, number, group, collection, title: `t${number}`, url: '', ...extra } as unknown as QueueRow);
const rows: QueueRow[] = [
  row('o/a', 1, 'review', 'Allyte'), row('o/a', 2, 'fit', 'Allyte'), row('o/b', 3, 'decision', 'Allyte'), row('o/b', 4, 'waiting', 'Allyte'),
  row('o/c', 5, 'review', 'Other'), row('o/c', 6, 'fit', 'Other'), row('o/a', 7, 'pinned', 'Allyte'), row('o/c', 8, 'snoozed', 'Other'),
  row('o/d', 9, 'review', 'Third'), row('o/d', 10, 'fit', 'Third'),
];
const sel = (repos: string[] = [], needs = false): Sel => ({ repos, milestones: [], search: '', needs });
/** The rows the list renders for a selection, with the pinned and snoozed groups left out. */
const listed = (s: Sel) => groupRows(visible(rows, s), !!s.needs).filter((g) => g.id !== 'pinned' && g.id !== 'snoozed').reduce((n, g) => n + g.rows.length, 0);

const combos: [string, Sel][] = [
  ['nothing', sel()],
  ['view only', sel([], true)],
  ['one collection', sel(['o/a', 'o/b'])],
  ['view x collection', sel(['o/a', 'o/b'], true)],
  ['two collections', sel(['o/a', 'o/b', 'o/c'])],
  ['view x two collections', sel(['o/a', 'o/b', 'o/c'], true)],
  ['one repo', sel(['o/c'])],
];

describe('tile counts', () => {
  // @req FR:reactor/board-page/filter.counts.one-source
  // @req FR:reactor/board-page/open.shown.count
  it.each(combos)('the header count equals the rendered list rows: %s', (_n, s) => {
    expect(counted(rows, s).length).toBe(listed(s));
  });
  // @req FR:reactor/board-page/filter.counts.same
  it('counts no pinned and no snoozed row in any tile', () => {
    expect(counted(rows, sel()).length).toBe(8);
    expect(needsCount(rows, sel())).toBe(4);
  });
  // @req FR:reactor/board-page/filter.counts.same
  it.each(combos)('the view tile and the collection tile equal the list they would show: %s', (_n, s) => {
    expect(needsCount(rows, s)).toBe(listed({ ...s, needs: true }));
    for (const t of collectionTiles(rows, s)) {
      const names = t.repos.map((r) => r.repo);
      expect(t.count).toBe(listed({ ...s, repos: names }));
      expect(t.needs).toBe(listed({ ...s, repos: names, needs: true }));
    }
  });
  // @req FR:reactor/board-page/filter.counts.same
  it('counts the union of several picked collections once, so the view tile equals the list', () => {
    const s = sel(['o/a', 'o/b', 'o/c', 'o/a'], true);
    expect(needsCount(rows, s)).toBe(listed(s));
    expect(needsCount(rows, s)).toBe(3);
  });
  // @req FR:reactor/board-page/filter.counts.same
  it('gives repo, milestone, and Latest counts from the same rows', () => {
    const s = sel(['o/a'], true);
    const rc = repoChips(rows, s).flatMap((c) => c.chips);
    expect(rc.find((c) => c.repo === 'o/a')!.count).toBe(listed(sel(['o/a'], true)));
    expect(milestoneChips(rows, s).reduce((n, c) => n + c.count, 0)).toBe(listed(s));
    expect(latestCount(rows, s)).toBe(0);
  });
  // @req FR:reactor/board-page/filter.scope.tile
  it('shows the real number, shortened only above 9,999', () => {
    expect(countText(99)).toBe('99');
    expect(countText(100)).toBe('100');
    expect(countText(9999)).toBe('9999');
    expect(countText(12345)).toBe('12k');
  });
});

// @req FR:reactor/followups/list.group
describe('suggested tasks in Needs decision', () => {
  it('counts a waiting suggested task as a row of Needs decision, in the repo of its source PR', async () => {
    const { followupRows } = await import('../src/FollowupsGroup');
    const fu = [{ id: 'a', repo: 'o/a', kind: 'pr', title: 'Fix', brief: '', sources: [{ pr: 'o/a#1', origin: 'report' }], state: 'waiting' }, { id: 'b', repo: 'o/a', kind: 'pr', title: 'Done', brief: '', sources: [{ pr: 'o/a#1', origin: 'report' }], state: 'done' }] as never;
    const all = [...rows, ...followupRows(fu, rows)];
    expect(counted(all, sel([], true)).length).toBe(counted(rows, sel([], true)).length + 1);
    expect(counted(all, sel(['o/c'], true)).length).toBe(counted(rows, sel(['o/c'], true)).length);
    expect(collectionTiles(all, sel()).find((t) => t.name === 'Allyte')!.count).toBe(collectionTiles(rows, sel()).find((t) => t.name === 'Allyte')!.count + 1);
  });
});
