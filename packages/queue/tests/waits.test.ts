import { describe, expect, it } from 'vitest';
import { stackBlockers } from '../src/blocked';
import { focusQueue } from '../src/focus';
import { classify } from '../src/path';
import { buildQueue } from '../src/queue';
import type { QueueRow } from '../src/schema';
import { NOW, ctx, pr } from './helpers';

const url = (n: number) => `https://github.com/o/r/pull/${n}`;
const at = (n: number, o: Parameters<typeof pr>[0] = {}) => pr({ repo: 'o/r', number: n, url: url(n), title: `PR ${n}`, ...o });
const one = at(1, { headRef: 'feature/one', baseRef: 'main' });
const two = at(11, { headRef: 'feature/two', baseRef: 'feature/one' });
const rows = (...facts: ReturnType<typeof at>[]) => buildQueue(facts, ctx()).rows;
const row = (n: number, ...facts: ReturnType<typeof at>[]) => rows(...facts).find((r) => r.number === n)!;

// @req FR:reactor/queue/rows.blocked-by.stack
describe('a stacked PR', () => {
  it('waits on the open PR whose head is its base', () => expect(stackBlockers(two, [one, two])).toEqual([{ repo: 'o/r', number: 1, source: 'stack' }]));
  it('does not count a long-lived branch, a fork, or another repo', () => {
    expect(stackBlockers(at(11, { baseRef: 'dev' }), [at(1, { headRef: 'dev' })])).toEqual([]);
    expect(stackBlockers(two, [{ ...one, fork: true }])).toEqual([]);
    expect(stackBlockers(two, [{ ...one, repo: 'o/other' }])).toEqual([]);
  });
  // @req FR:reactor/queue/rows.blocked-by.row
  // @req FR:reactor/queue/rows.blocked-by.reason
  it('carries the open PR it waits on, and says so', () => {
    const r = row(11, one, two);
    expect(r.detail?.waitsOn).toEqual([{ repo: 'o/r', number: 1, title: 'PR 1', url: url(1) }]);
    expect(r.detail?.stackedOn).toBe('o/r#1');
    expect(r.reason).toBe('Waits on PR 1 to merge.');
  });
  // @req FR:reactor/queue/rows.blocked-by.row
  it('never guesses from the numbers, nor counts a PR that is not open', () => {
    expect(row(11, at(1), at(11)).detail?.waitsOn).toBeUndefined();
    expect(row(11, at(11, { body: 'Depends on #1' })).detail?.waitsOn).toBeUndefined();
    expect(row(11, at(1), at(11, { body: 'Depends on #1' })).detail?.waitsOn?.[0]?.number).toBe(1);
  });
  // @req FR:reactor/focus/path.step.waits
  it('is no step to turn on Autopilot', () => {
    expect(classify(row(11, at(11)))).toEqual({ state: 'step', step: 'autopilot' });
    expect(classify(row(11, one, two))).toEqual({ state: 'others' });
  });
  // @req FR:reactor/focus/order.waits
  it('never comes before the PR it waits on in Focus', () => {
    const review = (n: number, o: Parameters<typeof pr>[0] = {}) => at(n, { author: 'dev', requested: ['owner'], reviews: [], ...o });
    const built = rows(review(1, { headRef: 'feature/one', createdAt: '2026-11-11T00:00:00Z' }), review(11, { baseRef: 'feature/one', createdAt: '2026-11-01T00:00:00Z' }));
    const step = built.map((r): QueueRow => ({ ...r, group: 'review', detail: { verdict: 'Approve', ...(r.detail?.waitsOn ? { waitsOn: r.detail.waitsOn } : {}) } as NonNullable<QueueRow['detail']> }));
    // The stacked PR is quicker, so the effort order alone would lead with it.
    step.forEach((r) => { r.minutes = r.number === 11 ? 1 : 9; });
    const q = focusQueue(step, { mode: 'all', now: NOW.getTime() });
    expect(q.map((c) => c.row.number)).toEqual([1, 11]);
  });
});
