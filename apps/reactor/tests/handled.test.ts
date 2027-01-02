import { describe, expect, it } from 'vitest';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { activityOf, changedSince } from '../src/host/driver/handled';

const row = (d: Record<string, unknown> = {}): QueueRow => ({ url: 'https://github.com/o/r/pull/1', repo: 'o/r', number: 1, title: 'T', action: 'sweep', reason: '', minutes: 1, collection: 'C', group: 'sweep', detail: { subject: 'T', head: 'abc', talk: 2, updatedAt: '2026-12-17T10:00:00Z', ...d } }) as never;

describe('what counts as a change', () => {
  // @req FR:reactor/sweep-driver/auto.handled.labels
  it('counts a change of an actionable label, and no change of a display label', () => {
    const base = row({ labelKey: 'status: autopilot' });
    const m = { end: 1, fp: activityOf(base)! };
    expect(changedSince(m, row({ labelKey: 'status: autopilot' }), 2).changed).toBe(false);
    expect(changedSince(m, row({ labelKey: '' }), 2).changed).toBe(true);
    expect(changedSince(m, row({ labelKey: 'needs: design|status: autopilot' }), 2).changed).toBe(true);
  });

  // @req FR:reactor/sweep-driver/auto.handled.labels.managed
  it('should stay unchanged when Needs: Attention or Needs: Review comes or goes', () => {
    // A bot removed the label after the baseline was read: this ran a PR again every hour.
    const flagged = changedSince({ end: 1 }, row({ labelKey: 'needs: attention|status: autopilot' }), 2).mark!;
    expect(changedSince(flagged, row({ labelKey: 'status: autopilot' }), 3).changed).toBe(false);
    expect(changedSince(flagged, row({ labelKey: 'needs: review|status: autopilot' }), 3).changed).toBe(false);
    const pre = changedSince({ end: 1 }, row({ labelKey: 'status: autopilot' }), 2).mark!.fp!;
    expect(changedSince({ end: 1, pre }, row({ labelKey: 'needs: attention|status: autopilot' }), 2).mark!.noop).toBe(true);
  });
  // @req FR:reactor/sweep-driver/auto.handled.upgrade
  it('gives a mark with no activity the activity of the first row that has some, and counts a later change from there', () => {
    const empty = { end: 1, fp: '', upd: '2026-12-01T00:00:00Z' };
    const now = row({ head: 'abc', talk: 2, updatedAt: '2026-12-01T00:00:00Z' });
    const up = changedSince(empty, now, 2);
    expect(up.changed).toBe(false);
    expect(up.mark).toMatchObject({ end: 1, fp: activityOf(now) });
    expect(changedSince(up.mark!, row({ head: 'abc', talk: 3, updatedAt: '2026-12-01T00:00:00Z' }), 3).changed).toBe(true);
    expect(changedSince(up.mark!, row({ head: 'abc', talk: 2, blockers: { conflict: true }, updatedAt: '2026-12-01T00:00:00Z' }), 3).changed).toBe(true);
    expect(changedSince(empty, row({ head: 'abc', talk: 2, updatedAt: '2026-12-02T00:00:00Z' }), 2)).toEqual({ changed: true });
  });
  // @req FR:reactor/sweep-driver/auto.noverdict
  it('counts a handled PR in Not reviewed with no verdict as changed once for each head commit, and never twice for the same head', () => {
    const r = (d: Record<string, unknown>) => ({ ...row({ head: 'h1', talk: 1, ...d }), group: 'unreviewed' as const });
    const m = { end: 1, fp: activityOf(r({}))! };
    const first = changedSince(m, r({}), 2);
    expect(first).toEqual({ changed: true, mark: { ...m, nv: 'h1' } });
    // The run that follows ends with no verdict again: the same head does not run again.
    expect(changedSince(first.mark!, r({}), 3).changed).toBe(false);
    // A new head is a change by itself, and a verdict ends the rule.
    expect(changedSince(first.mark!, r({ head: 'h2' }), 3).changed).toBe(true);
    expect(changedSince(m, r({ verdict: 'approve' }), 2).changed).toBe(false);
    // Other groups are not touched.
    expect(changedSince(m, { ...r({}), group: 'sweep' as never }, 2).changed).toBe(false);
  });
  // @req FR:reactor/sweep-driver/auto.handled.labels
  it('reads a mark saved before labels counted as the same PR when its other parts are the same', () => {
    const old = { end: 1, fp: JSON.stringify(['abc', 2, {}]) };
    expect(changedSince(old, row({ labelKey: 'status: autopilot' }), 2).changed).toBe(false);
    expect(changedSince(old, row({ labelKey: 'status: autopilot', head: 'def' }), 2).changed).toBe(true);
  });
});
