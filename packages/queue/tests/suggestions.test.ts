import { describe, expect, it } from 'vitest';
import { GitHub } from '../src/github';
import { milestoneSuggestions, reviewSuggestions, type MilestoneFacts } from '../src/suggestions';
import type { QueueFacts } from '../src/schema';

const ms = (number: number, title: string, dueOn?: string, openPrs = 1): MilestoneFacts => ({ number, title, openPrs, ...(dueOn ? { dueOn: `${dueOn}T07:00:00Z` } : {}) });
const of = (list: MilestoneFacts[], today = '2026-12-30') => milestoneSuggestions('acme/app', list, today);

describe('milestone suggestions', () => {
  // @req FR:reactor/followups/facts.milestone.overdue
  it('names each past due milestone that has open PRs', () => {
    expect(of([ms(1, 'Alpha', '2026-12-29'), ms(2, 'Beta', '2026-12-30'), ms(3, 'Old', '2026-01-01', 0)])).toEqual([
      { id: 'milestone-overdue:acme/app:1', type: 'overdue', repo: 'acme/app', url: 'https://github.com/acme/app/milestone/1', milestone: 'Alpha', dueOn: '2026-12-29', facts: 'Alpha|2026-12-29' },
    ]);
  });

  // @req FR:reactor/followups/facts.milestone.undated
  it('asks for a date only where open PRs wait', () => {
    expect(of([ms(1, 'Alpha'), ms(2, 'Beta', undefined, 0)]).map((s) => [s.type, s.milestone])).toEqual([['undated', 'Alpha']]);
  });

  // @req FR:reactor/followups/facts.milestone.order
  it('names a higher version that is due before a lower one, with the latest of the lower ones', () => {
    const got = of([ms(1, 'v1.2', '2027-03-01'), ms(2, 'v1.3', '2027-05-01'), ms(3, 'v1.10', '2027-02-01')]);
    expect(got).toEqual([{ id: 'milestone-order:acme/app:3', type: 'order', repo: 'acme/app', url: 'https://github.com/acme/app/milestone/3', milestone: 'v1.10', dueOn: '2027-02-01', other: 'v1.3', otherDueOn: '2027-05-01', facts: 'v1.10|2027-02-01|v1.3|2027-05-01' }]);
  });

  // @req FR:reactor/followups/facts.milestone.order
  it('compares versions of one name only, and reads no other number as a version', () => {
    expect(of([ms(1, 'Reactor 2.0', '2027-01-01'), ms(2, 'Catalyst 1.0', '2027-06-01'), ms(3, 'Sprint 9', '2027-01-01'), ms(4, 'Sprint 3', '2027-09-01')])).toEqual([]);
    expect(of([ms(1, 'Reactor v2', '2027-01-01'), ms(2, 'Reactor v1', '2027-06-01')])).toHaveLength(1);
  });
});

describe('review suggestions', () => {
  const pr = (number: number, comments?: number) => ({ repo: 'acme/app', number, ...(comments === undefined ? {} : { pendingReview: { url: `https://github.com/acme/app/pull/${number}#pullrequestreview-9`, body: 'secret', comments: Array.from({ length: comments }, () => ({ path: 'a', body: 'secret' })) } }) }) as unknown as QueueFacts;

  // @req FR:reactor/followups/facts.review
  // @req FR:reactor/followups/facts.review.private
  it('is one for each PR with a pending review, and carries no text of it', () => {
    const got = reviewSuggestions([pr(1, 2), pr(1, 2), pr(2)]);
    expect(got).toEqual([{ id: 'review:acme/app#1', type: 'review', repo: 'acme/app', number: 1, url: 'https://github.com/acme/app/pull/1#pullrequestreview-9', facts: 'https://github.com/acme/app/pull/1#pullrequestreview-9|2' }]);
    expect(JSON.stringify(got)).not.toContain('secret');
  });
});

describe('the read of the open milestones', () => {
  // @req FR:reactor/followups/facts.milestone.read
  // @req FR:reactor/followups/facts.readonly
  it('asks one query for many repos and counts open PRs only', async () => {
    const sent: { url: string; method?: string; query: string }[] = [];
    const fetch = async (url: string, init: { method?: string; body?: string }) => {
      sent.push({ url, method: init.method, query: (JSON.parse(init.body!) as { query: string }).query });
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { r0: { milestones: { nodes: [{ number: 4, title: 'v1', dueOn: null, pullRequests: { totalCount: 3 } }] } }, r1: null } }) };
    };
    const got = await new GitHub('t', fetch as never).openMilestones(['acme/app', 'acme/gone', 'bad repo']);
    expect([...got]).toEqual([['acme/app', [{ number: 4, title: 'v1', openPrs: 3 }]]]);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.query).toContain('pullRequests(states: OPEN) { totalCount }');
    expect(sent[0]!.query).not.toContain('mutation');
  });
});
