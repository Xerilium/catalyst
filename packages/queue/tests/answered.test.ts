import { describe, expect, it } from 'vitest';
import { blockersOf } from '../src/board';
import { pr } from './helpers';

const thread = (o: Record<string, unknown> = {}) => ({ resolved: false, lastAuthor: 'rev', lastBody: 'please fix', ...o });

// @req FR:reactor/queue/rows.blockers.answered
describe('a thread that is answered is no blocker', () => {
  it('counts only open threads that are not outdated and whose last comment is not the owner side', () => {
    const f = pr({ threads: [thread({ outdated: true }), thread({ lastAuthor: 'owner', lastBody: 'Fixed in 079c098' }), thread()] as never });
    expect(blockersOf(f, 'owner')?.threads?.count).toBe(1);
  });
  // The fixture of allyte-api#57: four outdated threads the AI answered, and one change request.
  it('leaves no thread blocker for four outdated answered threads and one change request', () => {
    const f = pr({
      threads: [1, 2, 3, 4].map(() => thread({ outdated: true, lastAuthor: 'owner', lastBody: 'Fixed in 079c098' })) as never,
      reviews: [{ author: 'Roland', state: 'CHANGES_REQUESTED', body: 'Merge blocker: the description contradicts this diff', commitOid: 'old' }],
      reviewDecision: 'CHANGES_REQUESTED',
    });
    const b = blockersOf(f, 'owner');
    expect(b?.threads).toBeUndefined();
    expect(b?.changes).toEqual(['Roland']);
  });
});

// @req FR:reactor/queue/groups.others.review
describe('a change request after answered threads', () => {
  it('waits on that reviewer, in Waiting on others', async () => {
    const { buildQueue } = await import('../src/queue');
    const { ctx } = await import('./helpers');
    const f = pr({
      number: 957, labels: ['Status: 🤖 Autopilot'], reviewDecision: 'CHANGES_REQUESTED',
      threads: [1, 2, 3, 4].map(() => thread({ outdated: true, lastAuthor: 'someone', lastBody: 'x' })) as never,
      reviews: [{ author: 'Roland', state: 'CHANGES_REQUESTED', body: 'Merge blocker: the description contradicts this diff', commitOid: 'old' }],
    });
    const row = buildQueue([f], ctx()).rows[0]!;
    expect(row.detail).toMatchObject({ waitingReview: 'Roland' });
  });
});

// @req FR:reactor/queue/rows.blockers.answered
describe('a thread that only the owner side wrote', () => {
  const c = (author: string, body = 'x') => ({ author, body, url: 'u' });
  it('stays open on the PR of the owner, where nobody else can answer: 44 open Catalyst comments are 44 open threads', () => {
    const f = pr({ threads: Array.from({ length: 44 }, () => thread({ lastAuthor: 'owner', comments: [c('owner')] })) as never });
    expect(blockersOf(f, 'owner')?.threads?.count).toBe(44);
  });
  it('is answered when someone else started it and the owner side wrote last', () => {
    const f = pr({ threads: [thread({ lastAuthor: 'owner', lastBody: 'Fixed in 079c098', comments: [c('rev'), c('owner', 'Fixed in 079c098')] })] as never });
    expect(blockersOf(f, 'owner')?.threads).toBeUndefined();
  });
});
