import { describe, expect, it } from 'vitest';
import type { GroupId, QueueRow } from '../src/schema';
import { classify, isStep } from '../src/path';
import { focusQueue } from '../src/focus';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const row = (n: number, group: GroupId, detail: Partial<NonNullable<QueueRow['detail']>> = {}, o: Partial<QueueRow> = {}): QueueRow => ({
  url: `https://github.com/a/r/pull/${n}`, repo: 'a/r', number: n, title: `PR ${n}`, action: 'approve', reason: '', minutes: 3, collection: 'c', group, ...o,
  detail: { subject: `PR ${n}`, ...detail },
});
const opts = [{ label: 'A', description: 'a' }, { label: 'B', description: 'b' }];
const q = (question: string, options: unknown[]) => ({ questions: [{ header: 'H', question, options }] }) as never;

// @req FR:reactor/focus/path.step
describe('a step changes the PR', () => {
  it('takes an approve or request-changes step only when the AI review is ready', () => {
    expect(classify(row(1, 'approval', { brief: 'Fine.', verdict: 'Safe to approve' }))).toEqual({ state: 'step', step: 'approve' });
    expect(classify(row(2, 'review', { brief: 'Bad.', verdict: 'Request changes' }))).toEqual({ state: 'step', step: 'request-changes' });
  });
  // @req FR:reactor/focus/path.ready
  it('keeps a PR with no ready review, or with a discuss verdict, with the AI', () => {
    expect(classify(row(1, 'approval')).state).toBe('ai');
    expect(classify(row(2, 'approval', { preparing: true, brief: 'x', verdict: 'approve' })).state).toBe('ai');
    expect(classify(row(3, 'approval', { brief: 'x', verdict: 'Discuss this' })).state).toBe('ai');
  });
  // @req FR:reactor/focus/path.step.never
  it('never makes a Review or Open the PR step', () => {
    for (const g of ['approval', 'review', 'unreviewed'] as GroupId[]) expect(isStep(row(1, g, { brief: 'x', verdict: 'Discuss' }))).toBe(false);
  });
  // @req FR:reactor/focus/path.ready.vague
  it('sends a vague question back to the AI and keeps a real one as a step', () => {
    expect(classify(row(1, 'decision', { question: q('  ', opts) })).state).toBe('ai');
    expect(classify(row(2, 'decision', { question: q('Should X prorate?', opts) }))).toEqual({ state: 'step', step: 'decision' });
    expect(classify(row(3, 'decision')).state).toBe('ai');
  });
  // @req FR:reactor/focus/path.nomerge
  it('makes a PR that can merge a Turn on Autopilot step, and a draft one too', () => {
    expect(classify(row(1, 'autopilot-approved', {}, { action: 'autopilot' }))).toEqual({ state: 'step', step: 'autopilot' });
    expect(classify(row(2, 'approval', { draft: true }, { action: 'autopilot' }))).toEqual({ state: 'step', step: 'autopilot' });
  });
  // @req FR:reactor/focus/queue.set.stalled
  it('makes a stalled PR an Assign to AI step', () => {
    expect(classify(row(1, 'my-wip', { stalled: 'No agent' }))).toEqual({ state: 'step', step: 'stalled' });
    expect(focusQueue([row(1, 'my-wip', { stalled: 'No agent' })], { now: NOW }).map((c) => c.key)).toEqual(['a/r#1']);
  });
  // @req FR:reactor/focus/path.ai
  it('holds queued, running, and waiting PRs off the path as work of the AI or of others', () => {
    expect(classify(row(1, 'pending')).state).toBe('ai');
    expect(classify(row(2, 'my-wip', { tori: { state: 'fixing', since: 'x', what: 'y' } })).state).toBe('ai');
    expect(classify(row(3, 'waiting-review')).state).toBe('others');
    expect(classify(row(4, 'snoozed')).state).toBe('later');
  });
});
