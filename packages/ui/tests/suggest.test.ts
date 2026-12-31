import { describe, expect, it } from 'vitest';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { suggestFilters } from '../src/suggest';

const row = (number: number, repo: string, collection: string, ms: string) => ({ repo, number, collection, group: 'approval', title: 't', url: '', detail: { milestone: { name: ms } } }) as unknown as QueueRow;
const rows = [row(1, 'a/api', 'Allyte', 'v1'), row(2, 'a/web', 'Allyte', 'v1'), row(3, 'm/ftk', 'MS', 'v16'), row(4, 'm/ftk', 'MS', 'v16'), row(5, 'm/ftk', 'MS', 'v17')];
const labels = (repos: string[], milestones: string[], last?: 'repos' | 'milestones') => suggestFilters(rows, { repos, milestones, search: '' }, false, last).map((s) => `${s.label} (${s.count})`);

describe('ways out of an empty view', () => {
  /** @req FR:reactor/board-page/open.none.suggest */
  it('offers the filter added last first, then the other, naming a whole collection', () => {
    expect(labels(['a/api', 'a/web'], ['v16'], 'milestones')).toEqual(['v16 (2)', 'Allyte (2)', 'api (1)', 'web (1)']);
    expect(labels(['a/api', 'a/web'], ['v16'], 'repos')[0]).toBe('Allyte (2)');
  });
  it('offers each of several milestones, never more than five, and none with no PR', () => {
    const got = labels(['a/api', 'a/web'], ['v16', 'v17', 'v99']);
    expect(got.length).toBeLessThanOrEqual(5);
    expect(got.join()).not.toContain('(0)');
    expect(got).toContain('v16 (2)');
  });
  it('offers nothing for one filter alone', () => {
    expect(labels(['a/api'], [])).toEqual([]);
  });
});
