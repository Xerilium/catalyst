import { describe, expect, it } from 'vitest';
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { STATUS_COOLDOWN_MS, createStatusPlanner, wantsStatus } from '../src/host/driver/status';

const row = (n: number, o: Partial<QueueRow> = {}): QueueRow => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: 't', action: 'review' as never, reason: '', minutes: 1, collection: 'c', group: 'review', stale: true, staleReason: 'x', ...o });
const list = (rows: QueueRow[]): QueueList => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'me', rows, stalled: 0, hidden: 0 }) as never;

describe('status planner', () => {
  // @req FR:reactor/sweep-driver/status.run
  it('updates only a stale row in a Catalyst repo with no Autopilot label that is not a draft', () => {
    expect(wantsStatus(row(1))).toBe(true);
    expect(wantsStatus(row(2, { stale: undefined }))).toBe(false);
    expect(wantsStatus(row(3, { group: 'sweep' as never }))).toBe(false);
    expect(wantsStatus(row(4, { group: 'autopilot-draft' }))).toBe(false);
    expect(wantsStatus(row(5, { detail: { subject: 's', draft: true } }))).toBe(false);
    const p = createStatusPlanner({ board: () => list([row(1), row(6, { repo: 'x/y' })]), catalyst: (r) => (r === 'o/r' ? true : undefined) });
    expect(p.pending()).toEqual([{ id: 'status:o/r#1', key: 'o/r#1', kind: 'update-status', repoClass: 'catalyst', at: '2026-12-17T10:00:00Z' }]);
  });
  /**
   * @req FR:reactor/sweep-driver/status.cooldown
   * @req FR:reactor/sweep-driver/status.changed
   * @req FR:reactor/sweep-driver/auto.handled.baseline
   */
  it('offers a PR again only once it changed after its last update, and never before the cooldown', () => {
    const T0 = Date.parse('2026-12-17T10:00:00Z');
    let t = T0;
    let board = { ...list([row(1, { detail: { subject: 's', head: 'a1', talk: 2 } })]), at: '2026-12-17T09:59:00Z' };
    const p = createStatusPlanner({ board: () => board, catalyst: () => true, now: () => t });
    p.started('o/r#1');
    // The first read after the update sets the baseline: the update itself is no change.
    board = { ...board, at: '2026-12-17T10:01:00Z', rows: [row(1, { detail: { subject: 's', head: 'a1', talk: 2 } })] };
    p.observe!();
    t = T0 + STATUS_COOLDOWN_MS;
    expect(p.pending()).toEqual([]);
    // A label alone is no change; a new comment is, and it waits for the cooldown.
    board = { ...board, at: '2026-12-17T10:20:00Z', rows: [row(1, { detail: { subject: 's', head: 'a1', talk: 3 } })] };
    t = T0 + 30 * 60_000;
    expect(p.pending()).toEqual([]);
    t = T0 + STATUS_COOLDOWN_MS;
    expect(p.pending()).toHaveLength(1);
  });
});
