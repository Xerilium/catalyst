import { describe, expect, it } from 'vitest';
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { withReactorWork } from '../src/host/reactor-work';

const NOW = Date.UTC(2026, 11, 21, 12);
const ago = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

const row = (n: number, group: string, detail: Record<string, unknown> = {}): QueueRow => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: `T${n}`, action: 'review', reason: '', minutes: 1, collection: 'C', group, detail }) as never;
const list = (rows: QueueRow[]): QueueList => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows, stalled: 0, hidden: 0 });
const groupOf = (l: QueueList, n: number) => l.rows.find((r) => r.number === n)!;

describe('Queued for AI holds all the work Reactor does or will do', () => {
  // @req FR:reactor/queue/groups.pending.reactor
  // @req FR:reactor/queue/groups.pending.sub
  it('moves each PR Reactor holds into Queued for AI with its subgroup and cause, one subgroup per PR, and leaves the rest where the board put them', () => {
    const rows = [row(1, 'review'), row(2, 'sweep'), row(3, 'unreviewed'), row(4, 'autopilot'), row(5, 'review'), row(6, 'sweep-active', { wip: true, wipAt: ago(2) }), row(7, 'sweep-active', { agent: 'https://claude.ai/x', updatedAt: ago(3) }), row(8, 'review'), row(9, 'sweep-active'), row(10, 'review'), row(11, 'sweep-active', { wip: true, wipAt: ago(30) }), row(12, 'sweep-active', { agent: 'https://claude.ai/x', updatedAt: ago(30) })];
    const out = withReactorWork(list(rows), [
      { key: 'o/r#1', sub: 'running', kind: 'sweep' },
      { key: 'o/r#2', sub: 'checking', kind: 'update-status' },
      { key: 'o/r#3', sub: 'queued', kind: 'review', why: 'a run on the PR' },
      { key: 'o/r#4', sub: 'next', kind: 'sweep', why: 'waits for the next look in 3 min' },
      { key: 'o/r#5', sub: 'waiting', kind: 'review', why: 'Memory 81% of 80%' },
      { key: 'o/r#8', sub: 'waiting', kind: 'sweep', why: 'parked until the PR changes' },
      // The same PR twice: the first subgroup in the order wins.
      { key: 'o/r#5', sub: 'next', kind: 'review' },
      { key: 'o/r#9', sub: 'running', kind: 'sweep' },
    ], NOW);
    expect(groupOf(out, 1)).toMatchObject({ group: 'pending', detail: { queued: { sub: 'running', kind: 'sweep' } } });
    expect(groupOf(out, 2).detail!.queued).toMatchObject({ sub: 'checking' });
    expect(groupOf(out, 3).detail!.queued).toEqual({ sub: 'queued', kind: 'review', why: 'a run on the PR' });
    expect(groupOf(out, 4).detail!.queued).toMatchObject({ sub: 'next', why: 'waits for the next look in 3 min' });
    expect(groupOf(out, 5).detail!.queued).toEqual({ sub: 'next', kind: 'review' });
    expect(groupOf(out, 9).group).toBe('pending');
    expect(groupOf(out, 8).detail!.queued).toMatchObject({ sub: 'waiting', why: 'parked until the PR changes' });
    // A WIP label with no Reactor run stays in its group, and the row says why.
    expect(groupOf(out, 6)).toMatchObject({ group: 'sweep-active', detail: { wipNote: 'WIP label, no Reactor run' } });
    // An agent session that is not Reactor's is left as it is.
    expect(groupOf(out, 7).detail!.wipNote).toBeUndefined();
    // Not held by Reactor: the PR stays where it was.
    expect(groupOf(out, 10).group).toBe('review');
    // A stale WIP label stays in its group too, with the note: the host tracks it and removes it. A stale session alone leaves the group.
    expect(groupOf(out, 11)).toMatchObject({ group: 'sweep-active', detail: { wipNote: 'WIP label, no Reactor run' } });
    expect(groupOf(out, 12).group).toBe('sweep');
    expect(groupOf(out, 12).detail!.wipNote).toBeUndefined();
    expect(out.rows).toHaveLength(12);
  });
  // @req FR:reactor/queue/groups.pending.wip
  it('shows a PR with a live run of Reactor only in Running now, and keeps the other PRs with the WIP label in their group, with a marker for held work', () => {
    const out = withReactorWork(list([row(1, 'sweep-active', { wip: true, wipAt: ago(2) }), row(2, 'sweep-active', { wip: true, wipAt: ago(40) })]), [
      { key: 'o/r#1', sub: 'running', kind: 'sweep' },
      { key: 'o/r#2', sub: 'queued', kind: 'review' },
    ], NOW);
    expect(groupOf(out, 1)).toMatchObject({ group: 'pending', detail: { queued: { sub: 'running', kind: 'sweep' } } });
    expect(groupOf(out, 2)).toMatchObject({ group: 'sweep-active', detail: { queued: { sub: 'queued' } } });
    expect(groupOf(out, 1).detail!.wipNote).toBeUndefined();
    expect(groupOf(out, 2).detail!.wipNote).toBeUndefined();
  });
  // @req FR:reactor/queue/groups.pending.reactor
  it('answers the same list when Reactor holds nothing', () => {
    const l = list([row(1, 'review')]);
    expect(withReactorWork(l, [], NOW)).toBe(l);
  });
});
