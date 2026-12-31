import { describe, expect, it } from 'vitest';
import { buildQueue } from '../src/queue';
import { GATES, readinessOf } from '../src/score';
import type { QueueFacts, QueueList } from '../src/schema';
import type { PrPolicy } from '../src/policy';
import { ctx, pr } from './helpers';

const none = { actions: [], comments: [] };
const build = (facts: QueueFacts[], policy: Partial<PrPolicy> = {}) => buildQueue(facts, ctx({ policy }), none);
/** PR numbers in score order, whatever the group. */
const ranked = (l: QueueList) => [...l.rows].sort((a, b) => a.detail!.rank! - b.detail!.rank!).map((r) => r.number);
const order = (facts: QueueFacts[], policy: Partial<PrPolicy> = {}) => ranked(build(facts, policy));
const why = (l: QueueList, n: number) => l.rows.find((r) => r.number === n)!.detail!.rankWhy;
const ms = (name: string, dueOn?: string) => ({ milestone: { name, ...(dueOn ? { dueOn } : {}) } });
const lines = (n: number) => ({ files: [{ path: 'a.ts', additions: n, deletions: 0 }, { path: '.xe/s.md', additions: n, deletions: 0 }] });

// @req FR:reactor/queue/list.rank.milestone
// @req FR:reactor/queue/policy.releases
describe('milestone', () => {
  it('ranks listed releases in the listed order, over every due date', () => {
    const a = pr({ number: 1, ...ms('v2', '2027-03-01') }), b = pr({ number: 2, ...ms('v1', '2027-01-01') }), c = pr({ number: 3, repo: 'acme/web', ...ms('v9') });
    expect(order([a, b, c], { releases: ['web=v9', 'acme/app=v2'] })).toEqual([3, 1, 2]);
  });
  it('matches a name alone in any repo, and a repo entry only in that repo', () => {
    const a = pr({ number: 1, ...ms('v5') }), b = pr({ number: 2, repo: 'acme/web', ...ms('v5') }), c = pr({ number: 3, ...ms('v4', '2027-01-01') });
    expect(order([c, a, b], { releases: ['other=v4', 'V5'] })).toEqual([1, 2, 3]);
  });
  it('ranks unlisted milestones by due date, then version name, and no milestone last', () => {
    const facts = [pr({ number: 1 }), pr({ number: 2, ...ms('v0.10') }), pr({ number: 3, ...ms('v0.9') }), pr({ number: 4, ...ms('v3', '2027-02-01T07:00:00Z') }), pr({ number: 5, ...ms('v2', '2027-02-01T09:00:00Z') }), pr({ number: 6, ...ms('v8', '2027-01-01') })];
    expect(order(facts)).toEqual([6, 5, 4, 3, 2, 1]);
  });
  it('never lets a later milestone pass an earlier one, whatever the other parts', () => {
    const late = pr({ number: 1, labels: ['release-blocker'], ...ms('v2', '2027-02-01') });
    const early = pr({ number: 2, draft: true, mergeable: 'CONFLICTING', ...ms('v1', '2027-01-01') });
    expect(order([late, early])).toEqual([2, 1]);
  });
});

// @req FR:reactor/queue/list.rank.parts
describe('the other parts, each only when the earlier ones are equal', () => {
  // @req FR:reactor/queue/list.rank.importance
  it('ranks blocker, priority, stretch, then none', () => {
    const facts = [pr({ number: 1 }), pr({ number: 2, labels: ['release stretch'] }), pr({ number: 3, labels: ['release priority'] }), pr({ number: 4, labels: ['release-blocker'], draft: true })];
    expect(order(facts)).toEqual([4, 3, 2, 1]);
  });
  // @req FR:reactor/queue/list.rank.readiness
  it('ranks own readiness before other readiness', () => {
    const otherHeld = pr({ number: 1, reviewDecision: 'REVIEW_REQUIRED', checks: [{ name: 'ci', state: 'pending' }] });
    const ownHeld = pr({ number: 2, checks: [{ name: 'custom', state: 'fail' }] });
    const free = pr({ number: 3 });
    expect(order([ownHeld, otherHeld, free])).toEqual([3, 1, 2]);
  });
  // @req FR:reactor/queue/list.rank.readiness
  // @req FR:reactor/queue/list.rank.gates
  // @req FR:reactor/queue/list.rank.facts
  it('scores each side 99 minus the percent unmet, never below 0', () => {
    expect(GATES.filter((g) => g.side === 'own').map((g) => g.id)).toEqual(['conflict', 'failed-check', 'draft', 'threads', 'changes']);
    expect(GATES.filter((g) => g.side === 'other').map((g) => g.id)).toEqual(['running-check', 'approval', 'dependency']);
    const all = pr({ draft: true, mergeable: 'CONFLICTING', reviewDecision: 'CHANGES_REQUESTED', checks: [{ name: 'custom', state: 'fail' }, { name: 'ci', state: 'pending' }], threads: [{ resolved: false, lastAuthor: 'bob', lastBody: 'x' }] });
    expect(readinessOf(all, 'owner', 1, 'own')).toEqual({ score: 0, unmet: 5 });
    expect(readinessOf(all, 'owner', 1, 'other')).toEqual({ score: 32, unmet: 2 });
    expect(readinessOf(pr(), 'owner', 0, 'own')).toEqual({ score: 99, unmet: 0 });
    expect(readinessOf(pr({ reviews: [{ author: 'bob', state: 'CHANGES_REQUESTED' }, { author: 'bob', state: 'COMMENTED' }] }), 'owner', 0, 'own').unmet).toBe(1);
    expect(readinessOf(pr({ reviews: [{ author: 'bob', state: 'CHANGES_REQUESTED' }, { author: 'bob', state: 'APPROVED' }] }), 'owner', 0, 'own').unmet).toBe(0);
  });
  // @req FR:reactor/queue/list.rank.time
  it('ranks fewer minutes before an older PR', () => {
    const small = pr({ number: 1, createdAt: '2026-11-10T00:00:00Z', ...lines(1) }), big = pr({ number: 2, createdAt: '2026-01-01T00:00:00Z', ...lines(200) });
    expect(order([big, small])).toEqual([1, 2]);
  });
  // @req FR:reactor/queue/list.rank.age
  it('ranks the older PR first', () => {
    expect(order([pr({ number: 1, createdAt: '2026-11-10T00:00:00Z' }), pr({ number: 2, createdAt: '2026-11-01T00:00:00Z' })])).toEqual([2, 1]);
  });
});

// @req FR:reactor/queue/list.rank.inherit
// @req FR:reactor/queue/list.rank.inherit.above
describe('inheritance', () => {
  const dep = (n: number) => ({ body: `Depends on #${n}` });
  it('gives a blocker the best score of all it blocks, through others, and sorts it just above', () => {
    const top = pr({ number: 1, labels: ['release-blocker'], ...ms('v1'), ...dep(2) });
    const mid = pr({ number: 2, ...dep(3) });
    const root = pr({ number: 3, draft: true });
    const next = pr({ number: 4, ...ms('v1') });
    const other = pr({ number: 5, labels: ['release-blocker'], ...ms('v2') });
    const l = build([top, next, other, mid, root], { releases: ['v1', 'v2'] });
    expect(ranked(l)).toEqual([3, 2, 1, 4, 5]);
    expect(why(l, 3)).toBe('v1 · blocker · unblocks 2');
  });
  it('works across repos', () => {
    const base = pr({ number: 1, repo: 'acme/lib', url: 'https://github.com/acme/lib/pull/1' });
    const needs = pr({ number: 2, body: 'Blocked by acme/lib#1', ...ms('v1') });
    const free = pr({ number: 3, ...ms('v2') });
    expect(order([free, needs, base])).toEqual([1, 2, 3]);
  });
  // @req FR:reactor/queue/list.rank.inherit.cycle
  it('ends with every PR placed when PRs wait on each other', () => {
    const a = pr({ number: 1, ...dep(2) }), b = pr({ number: 2, ...dep(3) }), c = pr({ number: 3, ...dep(1) }), d = pr({ number: 4, ...ms('v1'), ...dep(1) });
    const l = build([a, b, c, d]);
    expect(ranked(l)).toEqual([1, 2, 3, 4]);
    expect(why(l, 1)).toBe('v1 · unblocks 3');
  });
});

// @req FR:reactor/queue/list.rank
// @req FR:reactor/queue/list.rank.row
describe('rows', () => {
  it('orders rows by group, then by score', () => {
    const other = (o: Partial<QueueFacts>) => pr({ author: 'bob', requested: ['owner'], reviews: [], ...o });
    const mine = pr({ number: 1, ...ms('v1') }), big = other({ number: 2, ...ms('v2'), ...lines(1) }), small = other({ number: 3, ...ms('v3'), ...lines(1) });
    const l = build([mine, small, big]);
    expect(l.rows.map((r) => r.number)).toEqual([2, 3, 1]);
    expect(l.rows.map((r) => r.detail!.rank)).toEqual([2, 3, 1]);
  });
  it('says why in a few words', () => {
    const l = build([pr({ number: 1, ...ms('v16') }), pr({ number: 2, labels: ['release priority'], draft: true }), pr({ number: 3 })]);
    expect(why(l, 1)).toBe('v16 · 1 min');
    expect(why(l, 2)).toBe('priority · 1 to fix');
    expect(why(l, 3)).toBe('1 min');
  });
});
