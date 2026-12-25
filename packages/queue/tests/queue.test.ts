import { describe, expect, it } from 'vitest';
import { buildQueue, reviewedAtHead } from '../src/queue';
import { renderMd } from '../src/render';
import { HEAD, NOW, ctx, pr, unreviewed } from './helpers';

const AP = 'Status: 🤖 Autopilot';
const urls = (l: ReturnType<typeof buildQueue>) => l.rows.map((r) => r.url);

describe('reviewed gate', () => {
  // @req FR:reactor/queue/mine.reviewed
  // @req FR:reactor/queue/mine.reviewed.match
  it('a prefixed review on the head counts', () => expect(reviewedAtHead(pr(), ctx())).toBe(true));
  // @req FR:reactor/queue/mine.reviewed.match
  it('a prefixed review on an older commit does not', () => expect(reviewedAtHead(pr({ reviews: [{ author: 'owner', state: 'COMMENTED', body: '🤖 [AI] ok', commitOid: 'old' }] }), ctx())).toBe(false));
  // @req FR:reactor/queue/mine.reviewed
  it('a review with no prefix does not', () => expect(reviewedAtHead(pr({ reviews: [{ author: 'owner', state: 'COMMENTED', body: 'LGTM', commitOid: HEAD }] }), ctx())).toBe(false));
  it("another person's prefixed review does not count", () => expect(reviewedAtHead(pr({ reviews: [{ author: 'stranger', state: 'COMMENTED', body: '🤖 [AI] looks fine', commitOid: HEAD }] }), ctx())).toBe(false));
  // @req FR:reactor/queue/mine.reviewed.report
  it('a report for the head counts', () => {
    const p = unreviewed();
    expect(reviewedAtHead(p, ctx({ reports: new Map([[p.url.toLowerCase(), { owner: 'none', headSha: HEAD }]]) }))).toBe(true);
  });
  // @req FR:reactor/queue/mine.reviewed
  it('an unreviewed PR still shows on the board', () => expect(buildQueue([unreviewed()], ctx()).rows).toHaveLength(1));
});

describe('gate', () => {
  it("shows the owner's own Autopilot PR in Queued for AI, marked as Autopilot", () => { const row = buildQueue([pr({ labels: [AP] })], ctx()).rows[0]!; expect(row.group).toBe('pending'); expect(row.detail?.autopilot).toBe(true); });
  // @req FR:reactor/queue/mine.waiting
  it("shows another person's draft in Waiting on others, not hidden", () => {
    const l = buildQueue([pr({ author: 'dev', draft: true, requested: ['owner'] })], ctx());
    expect(l.rows[0]).toMatchObject({ group: 'waiting-draft', action: 'wait' });
    expect(l.hidden).toBe(0);
  });
  // @req FR:reactor/queue/groups.tree
  it('lists groups in tree order', () => {
    const l = buildQueue([pr({ author: 'dev', draft: true, requested: ['owner'] }), pr({ labels: [AP] }), pr(), pr({ labels: [AP, 'Status: 🚧 WIP'] }), pr({ draft: true })], ctx());
    expect(l.rows.map((r) => r.group)).toEqual(['pending', 'my-wip', 'autopilot', 'autopilot-draft', 'waiting-draft']);
  });
  // @req FR:reactor/queue/mine.waiting.unasked
  // @req FR:reactor/queue/hidden.why
  it('keeps off the board a PR that does not ask the owner, with the reason', () => {
    const none = pr({ author: 'dev' });
    const l = buildQueue([none], ctx());
    expect(l.rows).toEqual([]);
    expect(l.hiddenPrs?.map((h) => h.why)).toEqual(['others']);
    expect(l.hidden).toBe(1);
  });
  // @req FR:reactor/queue/mine.excluded
  it('keeps an excluded PR out of every group and lists it as excluded', () => {
    const d = pr({ author: 'dev', draft: true, requested: ['owner'] });
    const x = pr({ author: 'dev', draft: true, requested: ['owner'], repo: 'acme/secret', url: 'https://github.com/acme/secret/pull/7', number: 7 });
    const l = buildQueue([d, x], ctx({ policy: { excludeRepos: ['acme/secret'] } }));
    expect(l.rows.map((r) => r.number)).toEqual([d.number]);
    expect(l.hiddenPrs).toEqual([{ url: x.url, why: 'excluded' }]);
  });
  // @req FR:reactor/queue/list.group
  // @req FR:reactor/queue/list.action
  it('gives each row one group and one action', () => {
    const l = buildQueue([pr()], ctx());
    expect(l.rows).toHaveLength(1);
    expect(l.rows[0]).toMatchObject({ group: 'autopilot', action: 'autopilot', minutes: 1 });
  });
  // @req FR:reactor/queue/groups.live.checklist
  it('puts the own PR with a live validation checklist and no label in Needs live test', () => {
    const p = pr({ body: '## Live validation\n- [ ] Open it' });
    const l = buildQueue([p], ctx());
    expect(l.rows[0]).toMatchObject({ group: 'live', action: 'validate' });
    expect(l).not.toHaveProperty('pendingLive');
  });
  // @req FR:reactor/queue/groups.live.checklist
  it('leaves a draft or another person\'s PR with a checklist where it was', () => {
    const body = '## Live validation\n- [ ] Open it';
    expect(buildQueue([pr({ body, draft: true })], ctx()).rows[0]?.group).not.toBe('live');
    expect(buildQueue([pr({ body, author: 'dev', requested: ['owner'] })], ctx()).rows[0]?.group).not.toBe('live');
  });
  // @req FR:reactor/queue/hidden.unread
  it('counts a PR whose head read failed apart from other hidden PRs', () => {
    const l = buildQueue([pr({ author: 'dev', draft: true }), pr({ author: 'dev', unread: true, headOid: '' })], ctx());
    expect(l).toMatchObject({ hidden: 2, unread: 1 });
    expect('unread' in buildQueue([pr({ author: 'dev', draft: true })], ctx())).toBe(false);
  });
  // @req FR:reactor/queue/rows.stalled
  // @req FR:reactor/queue/hidden.count
  it('flags a stalled row with the reason and counts hidden PRs', () => {
    const l = buildQueue([pr({ checks: [{ name: 'ci', state: 'fail' }] }), pr({ author: 'dev', draft: true })], ctx());
    expect(l).toMatchObject({ stalled: 1, hidden: 1 });
    expect(l.rows[0]?.detail?.stalled).toBe('Failing check ci. No agent works on it.');
  });
  // @req FR:reactor/queue/rows.stalled
  it('does not flag a stalled row of another person, a draft, a paused PR, a fresh push, or an agent PR', () => {
    const fail = [{ name: 'ci', state: 'fail' as const }];
    const fresh = new Date(NOW.getTime() - 600_000).toISOString();
    const mine = pr({ checks: fail });
    const l = buildQueue([pr({ checks: fail, author: 'dev', requested: ['owner'] }), pr({ checks: fail, draft: true }), pr({ checks: fail, labels: ['Status: ⏸️ Paused'] }), pr({ checks: fail, updatedAt: fresh }), mine], ctx({ agentPrs: new Set([mine.url.toLowerCase()]) }));
    expect(l.stalled).toBe(0);
    expect(l.rows.some((r) => r.detail?.stalled)).toBe(false);
  });
  it('ignores a duplicate PR', () => {
    const p = pr();
    expect(buildQueue([p, p], ctx()).rows).toHaveLength(1);
  });
  it('stamps version, time, and user', () => expect(buildQueue([], ctx())).toEqual({ v: 1, at: NOW.toISOString(), user: 'owner', rows: [], stalled: 0, hidden: 0 }));
});

describe('one reason', () => {
  // @req FR:reactor/queue/list.reason.once
  it('gives each row one reason that every reader prints as is', () => {
    const l = buildQueue([pr()], ctx());
    expect(renderMd(l)).toContain(`| ${l.rows[0]!.reason} |`);
    expect(JSON.parse(JSON.stringify(l)).rows[0].reason).toBe(l.rows[0]!.reason);
  });
});

describe('order and words', () => {
  // @req FR:reactor/queue/policy.minutes
  it('spec lines move a PR later', () => {
    const big = pr({ files: [{ path: '.xe/features/x/spec.md', additions: 100, deletions: 0 }] });
    const small = pr({ files: [{ path: '.xe/features/x/spec.md', additions: 1, deletions: 0 }] });
    expect(urls(buildQueue([big, small], ctx()))).toEqual([small.url, big.url]);
  });
  // @req FR:reactor/queue/list.reason
  // @req FR:reactor/queue/list.reason.words
  it('every reason is under 10 words and never says hold, escalate, or blocked', () => {
    const t = { resolved: false, lastAuthor: 'owner', lastBody: 'HOLD: do not merge until I have checked the entire billing path end to end with the team' };
    const l = buildQueue([pr({ threads: [t] }), pr({ comments: [{ author: 'owner', body: '🤖 [AI] 🧭 Escalated: blocked on a very long question that keeps going on and on' }] })], ctx());
    for (const r of l.rows) {
      expect(r.reason.split(/\s+/).length).toBeLessThan(10);
      expect(r.reason).not.toMatch(/\b(hold|held|escalat\w*|blocked|blocker)\b/i);
    }
  });
});

describe('gate review author and counts', () => {
  // @req FR:reactor/queue/mine.reviewed.match
  it('ignores an agent-prefixed review by someone else or a dismissed one', () => {
    const body = '🤖 [AI] Review: clean.';
    expect(reviewedAtHead(pr({ reviews: [{ author: 'stranger', state: 'COMMENTED', body, commitOid: HEAD }] }), ctx())).toBe(false);
    expect(reviewedAtHead(pr({ reviews: [{ author: 'owner', state: 'DISMISSED', body, commitOid: HEAD }] }), ctx())).toBe(false);
  });
});

describe('pinned PRs bypass the list rules', () => {
  // @req FR:reactor/queue/groups.pinned.always
  it('gives a pinned PR that is excluded, or that does not ask the owner, a row with detail.pinnedHidden, and still counts it as hidden', () => {
    const asked = pr({ number: 901 });
    const others = pr({ number: 902, author: 'other' });
    const gone = pr({ number: 903, repo: 'acme/secret', url: 'https://github.com/acme/secret/pull/903' });
    const c = ctx({ policy: { excludeRepos: ['acme/secret'] }, pinned: new Set(['acme/app#902', 'acme/secret#903']) });
    const l = buildQueue([asked, others, gone], c);
    expect(l.rows.map((r) => [r.number, r.detail?.pinnedHidden])).toEqual(expect.arrayContaining([[901, undefined], [902, 'hidden'], [903, 'excluded']]));
    expect(l.rows).toHaveLength(3);
    const free = buildQueue([asked, others, gone], ctx({ policy: { excludeRepos: ['acme/secret'] } }));
    expect(free.rows.map((r) => r.number)).toEqual([901]);
    expect(free.hidden).toBe(2);
  });
  // @req FR:reactor/queue/groups.pinned.always
  it('marks a pinned PR with a live snooze', () => {
    const saved = { actions: [{ key: 'acme/app#904', kind: 'snooze' as const, at: NOW.toISOString(), until: '2026-11-20T00:00:00Z' }], comments: [] };
    const l = buildQueue([pr({ number: 904 })], ctx({ pinned: new Set(['acme/app#904']) }), saved as never);
    expect(l.rows[0]!.detail).toMatchObject({ pinnedHidden: 'snoozed' });
  });
});

describe('Autopilot PR fields for the queue overlay', () => {
  // @req FR:reactor/queue/groups.pending.autopilot.split
  // @req FR:reactor/queue/groups.others.review
  it('marks an approved PR, and names the reviewer an Autopilot PR waits on', () => {
    const a = pr({ number: 951, labels: ['Status: 🤖 Autopilot'], reviewDecision: 'APPROVED' });
    const b = pr({ number: 952, labels: ['Status: 🤖 Autopilot'], reviewDecision: 'CHANGES_REQUESTED', reviews: [{ author: 'roland', state: 'CHANGES_REQUESTED', body: 'x', commitOid: HEAD }] });
    const c = pr({ number: 953, labels: ['Status: 🤖 Autopilot'], reviews: [{ author: 'x', state: 'APPROVED', body: '', commitOid: HEAD }] });
    const rows = buildQueue([a, b, c], ctx()).rows;
    const by = (n: number) => rows.find((r) => r.number === n)!.detail!;
    expect(by(951)).toMatchObject({ approved: true });
    expect(by(951).waitingReview).toBeUndefined();
    expect(by(952)).toMatchObject({ waitingReview: 'roland' });
    expect(by(952).approved).toBeUndefined();
    expect(by(953)).toMatchObject({ approved: true });
  });
});

describe('the owner reviewed another person\'s PR', () => {
  // @req FR:reactor/queue/rows.reviewed
  it('says so with the open threads, the state, and the linked last note, and says nothing once approved', () => {
    const other = pr({ author: 'stranger', requested: ['owner'], reviews: [{ author: 'owner', state: 'COMMENTED', body: 'Please add a test for the empty case.', commitOid: HEAD }], threads: [{ resolved: false, lastAuthor: 'stranger', lastBody: 'ok', url: 'https://github.com/o/r/pull/1#discussion_r1', comments: [{ author: 'owner', body: 'Why not use the helper?' }, { author: 'stranger', body: 'Done' }] }] });
    const row = buildQueue([other], ctx()).rows[0]!;
    expect(row.group).toBe('changes');
    expect(row.reason).toBe('You reviewed it: 1 open thread, no approval.');
    expect(row.detail?.reviewed).toMatchObject({ threads: 1, state: 'commented', note: 'Please add a test for the empty case.', url: 'https://github.com/o/r/pull/1#discussion_r1' });
    const ok = buildQueue([{ ...other, reviews: [{ author: 'owner', state: 'APPROVED', body: 'ok', commitOid: HEAD }], threads: [] }], ctx()).rows[0]!;
    expect(ok.reason).not.toMatch(/You reviewed it/);
  });
});

describe('reasons that match the group', () => {
  // @req FR:reactor/queue/rows.waiting.reason
  it('names the author on another person\'s draft, never a decision of the owner', () => {
    const row = buildQueue([pr({ author: 'stranger', draft: true, requested: ['owner'] })], ctx()).rows[0]!;
    expect(row.group).toBe('waiting-draft');
    expect(row.reason).toBe('Waiting on stranger.');
  });
  // @req FR:reactor/queue/rows.autopilot.reason
  it('does not call an Autopilot draft reviewed when no AI review covers the head', () => {
    const row = buildQueue([pr({ labels: [AP], draft: true, reviews: [] })], ctx()).rows[0]!;
    expect(row.reason).toBe('No open threads.');
  });
});

describe('an escalated review', () => {
  // @req FR:reactor/queue/rows.escalated.reason
  it('sends an escalation with no question back to be reviewed, whatever holds the PR', () => {
    const p = pr({ author: 'stranger', requested: ['owner'], threads: [{ resolved: false, lastAuthor: 'stranger', lastBody: 'x', comments: [{ author: 'stranger', body: 'x' }] }] });
    const c = ctx({ reports: new Map([[p.url.toLowerCase(), { owner: 'none', headSha: HEAD, verdict: 'escalate', ask: 'The AI review needs your decision.' } as never]]) });
    const row = buildQueue([p], c).rows[0]!;
    expect(row.group).toBe('unreviewed');
    expect(row.reason).toBe('The AI review gave no reason. It needs a clearer review.');
    const bare = buildQueue([pr({ author: 'stranger', requested: ['owner'] })], ctx({ reports: new Map([[p.url.toLowerCase(), { owner: 'none', headSha: HEAD, verdict: 'escalate', ask: 'The AI review needs your decision.' } as never]]) })).rows[0]!;
    expect(bare.reason).not.toMatch(/escalated it/);
  });
});

describe('the generic reason', () => {
  // @req FR:reactor/queue/rows.generic.reason
  it('is never shown on a PR in Pending changes', () => {
    const p = pr({ author: 'stranger', requested: ['owner'], threads: [{ resolved: false, lastAuthor: 'owner', lastBody: 'x', comments: [{ author: 'owner', body: 'x' }] }] });
    const row = buildQueue([p], ctx()).rows[0]!;
    expect(row.reason).not.toBe('Your decision is due.');
  });
});

describe('an Autopilot PR that no thread blocks', () => {
  // @req FR:reactor/queue/rows.autopilot.blockers
  it('names a merge conflict or a failing check instead of calling the PR clean', () => {
    const conflict = buildQueue([pr({ mergeable: 'CONFLICTING' } as never)], ctx()).rows[0]!;
    expect(conflict.action).toBe('autopilot');
    expect(conflict.reason).toBe('Merge conflict with the base branch.');
    const failing = buildQueue([pr({ checks: [{ name: 'Test', state: 'fail' }] } as never)], ctx()).rows[0]!;
    expect(failing.reason).toBe('Failing check: Test.');
    expect(failing.reason).not.toMatch(/AI review clean/);
  });
});
