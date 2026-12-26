import { describe, expect, it } from 'vitest';
import { progressText } from '../src/actionNotice';

// @req FR:reactor/board-page/act.progress
describe('the progress notice of a requested action', () => {
  const pr = 'FH API #36';
  it('says at once that the request is made and starting', () => {
    expect(progressText('Sweep', pr, undefined)).toBe('Sweep requested on FH API #36 · starting');
  });
  it('gives the place and the reason the host waits', () => {
    expect(progressText('Sweep', pr, { state: 'waiting', rank: 2, why: 'no free slot' })).toBe('Sweep requested on FH API #36 · queued, position 2, waiting for a slot (no free slot)');
    expect(progressText('Sweep', pr, { state: 'waiting' })).toBe('Sweep requested on FH API #36 · queued, waiting for a slot');
  });
  it('follows the run and its end', () => {
    expect(progressText('Sweep', pr, { state: 'running' })).toBe('Sweep running on FH API #36');
    expect(progressText('Sweep', pr, 'done')).toBe('Sweep done on FH API #36');
  });
  it('says Not started, with the reason of the host, when the run never showed', () => {
    expect(progressText('Sweep', pr, { state: 'not-started' })).toBe('Sweep not started on FH API #36');
    expect(progressText('Sweep', pr, { state: 'not-started', reason: 'Sign in to GitHub' })).toBe('Sweep not started on FH API #36 · Sign in to GitHub');
  });
  it('uses the place of the host and ends as failed or cancelled with the plain cause', () => {
    expect(progressText('Sweep', pr, { state: 'waiting', rank: 5, position: 2, why: 'Waiting for memory: 91% used' })).toBe('Sweep requested on FH API #36 · queued, position 2, waiting for a slot (Waiting for memory: 91% used)');
    expect(progressText('Sweep', pr, { state: 'ended', outcome: 'failed', reason: 'gh is down' })).toBe('Sweep failed on FH API #36 · gh is down');
    expect(progressText('Sweep', pr, { state: 'ended', outcome: 'cancelled' })).toBe('Sweep cancelled on FH API #36');
  });
});
