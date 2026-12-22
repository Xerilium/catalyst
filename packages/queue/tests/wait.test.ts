import { describe, expect, it } from 'vitest';
import { QUEUED_SUBS, waitOf } from '../src/schema';

describe('what an Autopilot PR waits for', () => {
  // @req FR:reactor/sweep-driver/queue.totals.idle
  it('names the real wait: CI, a fix, a review, or a merge, and never a change', () => {
    const r = (detail: Record<string, unknown>) => waitOf({ detail } as never);
    expect(r({ ci: 'pending', approved: true })).toEqual({ why: 'Waiting for CI', sub: 'wait-ci' });
    expect(r({ ci: 'passing', approved: true })).toEqual({ why: 'Waiting for merge', sub: 'auto-approved' });
    expect(r({ ci: 'passing', approved: false })).toEqual({ why: 'Waiting for review', sub: 'auto-attention' });
    expect(r({ ci: 'passing', approved: true, waitingReview: 'Roland' })).toMatchObject({ why: 'Waiting for review' });
    expect(r({ approved: true, blockers: { conflict: true } })).toEqual({ why: 'Waiting for a conflict fix', sub: 'auto-attention' });
    expect(r({ approved: true, blockers: { checks: [{ state: 'fail' }] } })).toMatchObject({ why: 'Waiting for a CI fix' });
    expect(r({ blockers: { threads: { count: 1 } } })).toMatchObject({ why: 'Waiting for a reply on a thread' });
    expect(r({ blockers: { changes: ['x'] } })).toMatchObject({ why: 'Waiting for the requested changes' });
    for (const d of [{}, { ci: 'pending' }, { approved: true }]) expect(r(d).why).not.toMatch(/change$/i);
  });
  // @req FR:reactor/queue/groups.pending.sub
  it('has Waiting for CI after the Autopilot subgroups, and no waiting or retry subgroup', () => {
    expect(QUEUED_SUBS.slice(-3)).toEqual(['auto-approved', 'auto-attention', 'wait-ci']);
    expect(QUEUED_SUBS).not.toContain('waiting');
    expect(QUEUED_SUBS).not.toContain('retry');
  });
});
