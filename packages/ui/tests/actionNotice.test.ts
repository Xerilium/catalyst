import { describe, expect, it } from 'vitest';
import { progressText } from '../src/actionNotice';

// @req FR:reactor/board-page/act.progress
describe('the progress notice of a requested action', () => {
  const pr = 'FH API #36';
  it('says at once that the request is made and starting', () => {
    expect(progressText('Sweep', pr, undefined)).toBe('FH API #36: Sweep requested · starting');
  });
  it('gives the place and the reason the host waits', () => {
    expect(progressText('Sweep', pr, { state: 'waiting', rank: 2, why: 'no free slot' })).toBe('FH API #36: Sweep requested · queued, position 2, waiting for a slot (no free slot)');
    expect(progressText('Sweep', pr, { state: 'waiting' })).toBe('FH API #36: Sweep requested · queued, waiting for a slot');
  });
  it('follows the run and its end', () => {
    expect(progressText('Sweep', pr, { state: 'running' })).toBe('FH API #36: Sweep running');
    expect(progressText('Sweep', pr, 'done')).toBe('FH API #36: Sweep done');
  });
  it('says Not started, with the reason of the host, when the run never showed', () => {
    expect(progressText('Sweep', pr, { state: 'not-started' })).toBe('FH API #36: Sweep not started · Stopped before it reported a reason');
    expect(progressText('Sweep', pr, { state: 'not-started', reason: 'Sign in to GitHub' })).toBe('FH API #36: Sweep not started · Sign in to GitHub');
  });
  it('uses the place of the host and ends as failed or cancelled with the plain cause', () => {
    expect(progressText('Sweep', pr, { state: 'waiting', rank: 5, position: 2, why: 'Waiting for memory: 91% used' })).toBe('FH API #36: Sweep requested · queued, position 2, waiting for a slot (Waiting for memory: 91% used)');
    expect(progressText('Sweep', pr, { state: 'ended', outcome: 'failed', reason: 'gh is down' })).toBe('FH API #36: Sweep failed · gh is down');
    expect(progressText('Sweep', pr, { state: 'ended', outcome: 'cancelled' })).toBe('FH API #36: Sweep cancelled');
  });
});

// @req FR:reactor/actions/loop.menu
describe('the notice of a Loop', () => {
  it('names a Loop and the Loop of Loop then Autopilot the same, so phase one reads Loop running', async () => {
    const { progressAction } = await import('../src/actionNotice');
    expect(progressAction('loop')).toBe('Loop');
    expect(progressAction('loop-autopilot')).toBe('Loop');
    expect(progressAction('sweep')).toBe('Sweep');
    expect(progressText(progressAction('loop-autopilot'), 'API #36', { state: 'running' })).toBe('API #36: Loop running');
    expect(progressText('Loop', 'API #36', 'done')).toBe('API #36: Loop done');
  });
});
