import { describe, expect, it } from 'vitest';
import { queuedCommand, stillNeeded } from '../src/queued';
import type { Queued } from '../src/driver';
import { mk, NOW } from './rig';

const at = (min: number) => new Date(NOW - min * 60_000).toISOString();
const q = (over: Partial<Queued> = {}): Queued => ({ key: 'acme/app#3', kind: 'review', at: at(30), ...over });

describe('still needed', () => {
  /** @req FR:reactor/sweep-driver/monitor.queued.needed */
  it('says a request is not needed when the PR left the board', () => {
    expect(stillNeeded(q(), undefined, [], NOW)).toEqual({ verdict: 'stale', text: 'PR #3 is no longer on the board: it was merged, closed, or hidden. This review is probably not needed.' });
  });
  /** @req FR:reactor/sweep-driver/monitor.queued.needed */
  it('says a request is not needed when an agent already works on the PR', () => {
    expect(stillNeeded(q(), mk(3, 'unreviewed'), [{ key: 'acme/app#3', status: 'running' }], NOW).verdict).toBe('stale');
    expect(stillNeeded(q(), mk(3, 'unreviewed', { agent: 'pr-sweep' }), [], NOW).text).toBe('An agent already works on PR #3. This review is probably not needed.');
    // A finished run does not count.
    expect(stillNeeded(q(), mk(3, 'unreviewed'), [{ key: 'acme/app#3', status: 'done' }], NOW).verdict).toBe('needed');
  });
  /** @req FR:reactor/sweep-driver/monitor.queued.needed */
  it('says a request may not be needed when the PR moved out of the groups its kind serves', () => {
    expect(stillNeeded(q(), mk(3, 'waiting'), [], NOW)).toEqual({ verdict: 'maybe', text: 'PR #3 is now in ⌛ Waiting on others: Pending merge. This review may not be needed.' });
    expect(stillNeeded(q({ kind: 'sweep' }), mk(3, 'sweep'), [], NOW).verdict).toBe('needed');
    expect(stillNeeded(q({ kind: 'sweep' }), mk(3, 'approval'), [], NOW).verdict).toBe('maybe');
    expect(stillNeeded(q({ kind: 'autopilot' }), mk(3, 'autopilot'), [], NOW).verdict).toBe('maybe');
    // A comment or an assist fits any group.
    expect(stillNeeded(q({ kind: 'comment' }), mk(3, 'waiting'), [], NOW).verdict).toBe('needed');
  });
  /** @req FR:reactor/sweep-driver/monitor.queued.needed */
  it('says to check a request when the PR changed after it was queued', () => {
    expect(stillNeeded(q(), mk(3, 'unreviewed', { updatedAt: at(5) }), [], NOW)).toEqual({ verdict: 'maybe', text: 'PR #3 changed 5 min ago, after you queued this. Check that it is still needed.' });
    expect(stillNeeded(q(), mk(3, 'unreviewed', { updatedAt: at(40) }), [], NOW)).toEqual({ verdict: 'needed', text: 'PR #3 is still in 👀 Needs review: Pending AI review. This review is still needed.' });
  });
});

describe('the command of a request', () => {
  /** @req FR:reactor/sweep-driver/monitor.queued.detail */
  it('names the command each kind runs, and the comment text', () => {
    expect(queuedCommand(q())).toBe('In a Catalyst repo: /catalyst:pr-review 3. In any other repo: its own review command.');
    expect(queuedCommand(q({ kind: 'sweep' }))).toBe('In a Catalyst repo: /catalyst:pr-sweep 3. In any other repo: its own sweep command.');
    expect(queuedCommand(q({ kind: 'assist' }))).toBe('No fixed command: the agent reads the PR and does what it needs next.');
    expect(queuedCommand(q({ kind: 'autopilot' }))).toBe('Adds the Autopilot label, then a sweep: /catalyst:pr-sweep 3.');
    expect(queuedCommand(q({ kind: 'comment', text: 'fix the test' }))).toBe('The agent gets this comment as its task.');
  });
});
