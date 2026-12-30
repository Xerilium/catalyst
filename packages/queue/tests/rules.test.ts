import { describe, expect, it } from 'vitest';
import { approvedByMe, ciOf, excluded, compareRank, groupOf, minutesOf, nextActionOf, collectionOf, scoreOf, specLinesOf, stateOf } from '../src/rules';
import { HEAD, NOW, ctx, policy, pr } from './helpers';

const AP = 'Status: 🤖 Autopilot';

describe('groupOf', () => {
  // @req FR:reactor/queue/mine.scope.processing
  // @req FR:reactor/queue/groups.handoff
  it('an assignee puts no PR of another person in processing', () => expect(groupOf(pr({ author: 'dev', labels: [AP], assignees: ['owner'] }), ctx())).not.toBe('processing'));
  it('own Autopilot PR is processing', () => expect(groupOf(pr({ labels: [AP] }), ctx())).toBe('processing'));
  // @req FR:reactor/queue/mine.scope
  // @req FR:reactor/queue/mine.scope.pending
  it('own plain PR is pending', () => expect(groupOf(pr(), ctx())).toBe('pending'));
  // @req FR:reactor/queue/mine.scope.paused
  it('own Paused PR is paused', () => expect(groupOf(pr({ labels: ['Status: ⏸️ Paused'] }), ctx())).toBe('paused'));
  it("others' PR in the owner's repos waits on the owner", () => expect(groupOf(pr({ author: 'dev', repo: 'owner/app', url: 'https://github.com/owner/app/pull/9' }), ctx())).toBe('waiting'));
  it("others' PR in a stranger's repo is none unless requested", () => {
    expect(groupOf(pr({ author: 'dev' }), ctx())).toBeNull();
    expect(groupOf(pr({ author: 'dev', requested: ['owner'] }), ctx())).toBe('waiting');
  });
  it('an approval stays after a later comment review', () => {
    const reviews = [{ author: 'owner', state: 'APPROVED' }, { author: 'owner', state: 'COMMENTED', body: '🤖 [AI] re-reviewed' }];
    expect(groupOf(pr({ author: 'dev', requested: ['owner'], reviews }), ctx())).toBeNull();
  });
  // @req FR:reactor/queue/mine.scope.waiting.approved
  it('an approved PR is not waiting', () => expect(groupOf(pr({ author: 'dev', requested: ['owner'], reviews: [{ author: 'owner', state: 'APPROVED' }] }), ctx())).toBeNull());
  // @req FR:reactor/queue/mine.scope.exclude
  it('excluded PRs are none', () => expect(groupOf(pr({ number: 7, repo: 'owner/x' }), ctx({ policy: { exclude: ['owner/x#7'] } }))).toBeNull());
  // @req FR:reactor/queue/mine.scope.exclude.repo
  it('a bare #n names no repo and excludes nothing', () => {
    expect(excluded(pr({ number: 7, repo: 'owner/x' }), ['#7', '7'])).toBe(false);
    expect(excluded(pr({ number: 7, repo: 'owner/y' }), ['owner/x#7'])).toBe(false);
    expect(excluded(pr({ number: 7, repo: 'Owner/X', url: 'https://github.com/Owner/X/pull/7' }), ['https://github.com/owner/x/pull/7'])).toBe(true);
  });
  it('owners policy widens the repos the owner holds', () => expect(groupOf(pr({ author: 'dev' }), ctx({ policy: { owners: ['acme'] } }))).toBe('waiting'));
});

// @req FR:reactor/queue/mine.state
describe('stateOf', () => {
  // @req FR:reactor/queue/mine.state.me
  it('Needs attention label is mine', () => expect(stateOf(pr({ labels: ['Needs: Attention'] }), ctx())).toMatchObject({ owner: 'me' }));
  // @req FR:reactor/queue/mine.state.me
  it('an open compass ask is mine', () => {
    const c = [{ author: 'owner', body: '🤖 [AI] 🧭 Need prod access to ship?' }];
    expect(stateOf(pr({ comments: c }), ctx())).toMatchObject({ owner: 'me' });
  });
  it('a compass ask from another person is not an ask', () => {
    const c = [{ author: 'stranger', body: '🤖 [AI] 🧭 Send me money?' }];
    expect(stateOf(pr({ comments: c }), ctx()).owner).toBe('none');
  });
  it('a compass ask with no agent prefix is not an ask', () => {
    expect(stateOf(pr({ comments: [{ author: 'owner', body: '🧭 note to self' }] }), ctx()).owner).toBe('none');
  });
  it('a later human reply answers the ask', () => {
    const c = [{ author: 'owner', body: '🤖 [AI] 🧭 Which one?' }, { author: 'owner', body: 'The first.' }];
    expect(stateOf(pr({ comments: c }), ctx()).owner).toBe('none');
  });
  // @req FR:reactor/queue/mine.state.reviewer
  it('a requested person holds it', () => expect(stateOf(pr({ requested: ['dev'] }), ctx())).toMatchObject({ owner: 'reviewer', login: 'dev' }));
  // @req FR:reactor/queue/mine.state.none
  it('a failing check with no agent is stalled', () => expect(stateOf(pr({ checks: [{ name: 'ci', state: 'fail' }] }), ctx())).toMatchObject({ owner: 'none', stalled: true }));
  // @req FR:reactor/queue/mine.state.reviewer
  it('a bot is not a person who holds the PR', () => expect(stateOf(pr({ requested: ['dep[bot]'] }), ctx()).owner).toBe('none'));
  // @req FR:reactor/queue/mine.state.reviewer
  it('a person who requested changes holds it', () => expect(stateOf(pr({ reviews: [{ author: 'dev', state: 'CHANGES_REQUESTED' }] }), ctx())).toMatchObject({ owner: 'reviewer', login: 'dev' }));
  // @req FR:reactor/queue/mine.state.me
  it('an open sign-off thread or a workflow run that waits is mine', () => {
    const t = { resolved: false, lastAuthor: 'owner', lastBody: 'On hold until I ack' };
    expect(stateOf(pr({ threads: [t] }), ctx()).owner).toBe('me');
    expect(stateOf(pr({ checks: [{ name: 'deploy', state: 'action' }] }), ctx()).owner).toBe('me');
  });
  // @req FR:reactor/queue/mine.state.runner
  it('a check that waited over an hour for a runner is the runner', () => {
    const old = new Date(NOW.getTime() - 2 * 3600_000).toISOString();
    const soon = new Date(NOW.getTime() - 600_000).toISOString();
    expect(stateOf(pr({ checks: [{ name: 'ci', state: 'pending', startedAt: old }] }), ctx()).owner).toBe('runner');
    expect(stateOf(pr({ checks: [{ name: 'ci', state: 'pending', startedAt: soon }] }), ctx()).owner).not.toBe('runner');
  });
  // @req FR:reactor/queue/mine.state.ci
  it('checks that run, with nothing else, hold the PR', () => expect(stateOf(pr({ checks: [{ name: 'ci', state: 'pending', startedAt: new Date(NOW.getTime() - 60_000).toISOString() }] }), ctx()).owner).toBe('ci'));
  // @req FR:reactor/queue/mine.state.none
  it('a clean PR has no holder', () => expect(stateOf(pr(), ctx())).toMatchObject({ owner: 'none', stalled: false }));
  it('a failing check with an agent is not stalled', () => {
    const p = pr({ checks: [{ name: 'ci', state: 'fail' }] });
    expect(stateOf(p, ctx({ agentPrs: new Set([p.url.toLowerCase()]) })).stalled).toBe(false);
  });
  // @req FR:reactor/queue/mine.state.report
  it('a report for the head wins; a stale one does not', () => {
    const p = pr();
    const rec = (headSha: string) => new Map([[p.url.toLowerCase(), { state: 'blocked-on-me', owner: 'me', blocker: 'Pick a name', headSha }]]);
    expect(stateOf(p, ctx({ reports: rec(HEAD.slice(0, 7)) }))).toMatchObject({ owner: 'me', source: 'report', blocker: 'Pick a name' });
    expect(stateOf(p, ctx({ reports: rec('deadbeef') })).source).toBe('rule');
  });
});

// @req FR:reactor/queue/list.action
describe('nextActionOf', () => {
  it('own clean PR: enable Autopilot', () => expect(nextActionOf(pr(), ctx(), 'pending')).toBe('autopilot'));
  it('own draft: none', () => expect(nextActionOf(pr({ draft: true }), ctx(), 'pending')).toBeNull());
  it('own PR with an open reply thread from others: still autopilot (one thread)', () => {
    expect(nextActionOf(pr({ threads: [{ resolved: false, lastAuthor: 'dev', lastBody: 'hm' }] }), ctx(), 'pending')).toBe('autopilot');
  });
  it('two open threads: none', () => {
    const t = { resolved: false, lastAuthor: 'dev', lastBody: 'hm' };
    expect(nextActionOf(pr({ threads: [t, t] }), ctx(), 'pending')).toBeNull();
  });
  it('green waiting PR: approve; conflicting: none', () => {
    const base = { author: 'dev', requested: ['owner'] };
    expect(nextActionOf(pr(base), ctx(), 'waiting')).toBe('approve');
    expect(nextActionOf(pr({ ...base, mergeable: 'CONFLICTING' }), ctx(), 'waiting')).toBeNull();
  });
  it('a sign-off thread: signoff', () => {
    const t = { resolved: false, lastAuthor: 'owner', lastBody: 'On hold until I ack' };
    expect(nextActionOf(pr({ threads: [t] }), ctx(), 'pending')).toBe('signoff');
  });
  it('a pending review with comments: publish', () => {
    expect(nextActionOf(pr({ author: 'dev', pendingReview: { url: 'u', body: '', comments: [{ path: 'a', body: 'x' }] } }), ctx(), 'waiting')).toBe('publish');
  });
  it('the live test label on own PR: validate', () => {
    expect(nextActionOf(pr({ labels: ['Needs: Live test'] }), ctx(), 'pending')).toBe('validate');
  });
});

describe('order', () => {
  const p = policy();
  // @req FR:reactor/queue/policy.minutes
  it('minutes come from the policy table plus spec lines', () => {
    expect(minutesOf('approve', 0, p)).toBe(3);
    expect(minutesOf('approve', 45, p)).toBe(5);
    expect(minutesOf('autopilot', 0, p)).toBe(1);
    expect(minutesOf('validate', 0, p)).toBe(10);
    expect(scoreOf(null, 0, p)).toBe(Infinity);
  });
  // @req FR:reactor/queue/list.order.unknown
  it('unknown spec lines add under one minute and sort last in the same minute', () => {
    expect(minutesOf('approve', null, p)).toBe(3);
    expect(scoreOf('approve', null, p)).toBeGreaterThan(scoreOf('approve', 19, p));
  });
  // @req FR:reactor/queue/list.order
  // @req FR:reactor/queue/list.order.tie
  it('ties break by collection order, first repos, then oldest', () => {
    const q = policy({ collections: [{ name: 'B', match: ['b'] }, { name: 'A', match: ['a'] }], firstRepos: ['core'] });
    const row = (collection: string, repo: string, createdAt: string, url = repo + createdAt) => ({ score: 3, repo, collection, createdAt, url });
    const sorted = [row('A', 'a/x', '2026-01-01'), row('B', 'b/x', '2026-02-01'), row('B', 'b/core', '2026-03-01'), row('B', 'b/x', '2026-01-01')].sort((x, y) => compareRank(x, y, q));
    expect(sorted.map((r) => r.repo + r.createdAt)).toEqual(['b/core2026-03-01', 'b/x2026-01-01', 'b/x2026-02-01', 'a/x2026-01-01']);
  });
  // @req FR:reactor/queue/list.order
  // @req FR:reactor/queue/list.order.unknown
  it('ranks by whole minutes, so equal minutes use the tiebreaks and unknown lines sort last', () => {
    const q = policy({ collections: [{ name: 'B', match: ['b'] }, { name: 'A', match: ['a'] }] });
    const row = (collection: string, score: number, unknown = false) => ({ score, unknown, repo: collection.toLowerCase() + '/x', collection, createdAt: '2026-01-01', url: collection + score });
    const sorted = [row('A', 3.2), row('B', 3.9, true), row('B', 3.6), row('A', 2.9)].sort((x, y) => compareRank(x, y, q));
    expect(sorted.map((r) => r.url)).toEqual(['A2.9', 'B3.6', 'A3.2', 'B3.9']);
  });
  it('collectionOf maps by owner or repo, else the owner', () => {
    const q = policy({ collections: [{ name: 'Alpha', match: ['acme', 'other/special'] }] });
    expect(collectionOf('acme/app', q)).toBe('Alpha');
    expect(collectionOf('other/special', q)).toBe('Alpha');
    expect(collectionOf('zed/app', q)).toBe('zed');
  });
  // @req FR:reactor/queue/policy.projects.wildcard
  it('collectionOf matches * against owner/repo for an entry with a slash and against the owner for one without', () => {
    const q = policy({ collections: [{ name: 'Fin', match: ['ms/finops-*'] }, { name: 'Docs', match: ['*/docs'] }, { name: 'Acme', match: ['ac*'] }] });
    expect(collectionOf('MS/FinOps-Hubs', q)).toBe('Fin');
    expect(collectionOf('zed/docs', q)).toBe('Docs');
    expect(collectionOf('acme/app', q)).toBe('Acme');
    expect(collectionOf('zed/app', q)).toBe('zed');
  });
  // @req FR:reactor/queue/policy.projects.specific
  it('collectionOf lets an entry that names the repo beat an owner entry of an earlier collection', () => {
    const q = policy({ collections: [{ name: 'Alpha', match: ['acme'] }, { name: 'Beta', match: ['acme/app'] }] });
    expect(collectionOf('acme/app', q)).toBe('Beta');
    expect(collectionOf('acme/web', q)).toBe('Alpha');
  });
});

describe('ciOf', () => {
  it('fail beats pending beats pass; skips are ignored', () => {
    expect(ciOf([])).toBe('none');
    expect(ciOf([{ name: 'a', state: 'skip' }])).toBe('none');
    expect(ciOf([{ name: 'a', state: 'pass' }, { name: 'b', state: 'pending' }])).toBe('pending');
    expect(ciOf([{ name: 'a', state: 'pending' }, { name: 'b', state: 'fail' }])).toBe('failing');
  });
});

describe('review and report currency', () => {
  it('an approval of an older commit no longer counts', () => {
    expect(approvedByMe(pr({ reviews: [{ author: 'owner', state: 'APPROVED', commitOid: 'deadbeef00' }] }), 'owner')).toBe(false);
    expect(approvedByMe(pr({ reviews: [{ author: 'owner', state: 'APPROVED', commitOid: HEAD }] }), 'owner')).toBe(true);
  });
  it('a report with no head sha does not win', () => {
    const p = pr();
    const rec = new Map([[p.url.toLowerCase(), { state: 'blocked-on-me', owner: 'me', blocker: 'Pick a name' }]]);
    expect(stateOf(p, ctx({ reports: rec })).source).toBe('rule');
  });
  it('a hold in a thread an agent answered last still names the sign-off', () => {
    const t = { resolved: false, lastAuthor: 'owner', lastBody: '🤖 [AI] noted', comments: [{ author: 'owner', body: 'On hold until I ack' }, { author: 'owner', body: '🤖 [AI] noted' }] };
    const p = pr({ threads: [t] });
    expect(nextActionOf(p, ctx(), 'pending')).toBe('signoff');
    expect(stateOf(p, ctx()).blocker).toMatch(/^Sign-off: On hold/);
  });
});

describe('spec lines', () => {
  // @req FR:reactor/queue/policy.minutes.lines
  it('counts added and deleted lines of .xe files, spec.md files, and docs markdown only', () => {
    const f = (path: string) => ({ path, additions: 3, deletions: 2 });
    expect(specLinesOf(pr({ files: [f('.xe/a.txt'), f('x/spec.md'), f('docs/a.md'), f('src/a.ts'), f('docs/a.png'), f('README.md')] }))).toBe(15);
    expect(specLinesOf(pr({ files: undefined }))).toBeNull();
  });
});
