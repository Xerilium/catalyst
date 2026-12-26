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
});
