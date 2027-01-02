import { describe, expect, it } from 'vitest';
import { approvedBefore } from '../src/rules';
import { reasonOf } from '../src/strings';

const pr = (commitOid: string, state = 'APPROVED') => ({ headOid: 'b2', reviews: [{ author: 'Me', state, commitOid }] }) as never;

// @req FR:reactor/queue/list.reason.approve-again
describe('the reason after a new commit', () => {
  it('says that commits came after the approval of the owner', () => {
    expect(approvedBefore(pr('a1'), 'me')).toBe(true);
    expect(approvedBefore(pr('b2'), 'me')).toBe(false);
    expect(approvedBefore(pr('a1', 'CHANGES_REQUESTED'), 'me')).toBe(false);
    expect(reasonOf('approve', '', { ci: 'passing', unresolved: 0, reviewComments: 0, again: true })).toBe('New commits since your approval.');
  });
});
