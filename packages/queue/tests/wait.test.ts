import { describe, expect, it } from 'vitest';
import { QUEUED_SUBS, waitOf } from '../src/schema';

describe('what an Autopilot PR waits for', () => {
  // @req FR:reactor/sweep-driver/queue.totals.idle
  it('names the real wait: CI, a fix, a review, or a merge, and never a change', () => {
    const r = (detail: Record<string, unknown>) => waitOf({ detail } as never);
    expect(r({ ci: 'pending', approved: true })).toEqual({ why: 'Waiting for CI', sub: 'wait-ci' });
    expect(r({ ci: 'passing', approved: true })).toEqual({ why: 'Waiting for merge', sub: 'update' });
    expect(r({ ci: 'passing', approved: false })).toEqual({ why: 'Waiting for review', sub: 'update' });
    expect(r({ ci: 'passing', approved: true, waitingReview: 'Roland' })).toMatchObject({ why: 'Waiting for review' });
    expect(r({ approved: true, blockers: { conflict: true } })).toEqual({ why: 'Waiting for a conflict fix', sub: 'update' });
    expect(r({ approved: true, blockers: { checks: [{ state: 'fail' }] } })).toMatchObject({ why: 'Waiting for a CI fix' });
    expect(r({ blockers: { threads: { count: 1 } } })).toMatchObject({ why: 'Waiting for a reply on a thread' });
    expect(r({ blockers: { changes: ['x'] } })).toMatchObject({ why: 'Waiting for the requested changes' });
    for (const d of [{}, { ci: 'pending' }, { approved: true }]) expect(r(d).why).not.toMatch(/change$/i);
  });
  // @req FR:reactor/queue/groups.pending.sub
  it('has the subgroups by action type, and no Autopilot subgroup', () => {
    expect(QUEUED_SUBS).toEqual(['running', 'checking', 'review', 'update', 'wait-ci', 'wip']);
  });
});
