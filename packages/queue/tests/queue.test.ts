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
  it("shows the owner's own Autopilot PR in a sweep group", () => expect(buildQueue([pr({ labels: [AP] })], ctx()).rows[0]?.group).toBe('autopilot-review'));
  // @req FR:reactor/queue/groups.unasked
  // @req FR:reactor/queue/groups.unasked.why
  it("shows another person's draft in Others' PRs with the reason", () => {
    const l = buildQueue([pr({ author: 'dev', draft: true, requested: ['owner'] })], ctx());
    expect(l.rows[0]).toMatchObject({ group: 'others', action: 'wait', detail: { why: 'Draft' } });
    expect(l.hidden).toBe(0);
  });
  // @req FR:reactor/queue/groups.unasked.last
  it("lists Others' PRs after every other group", () => {
    const l = buildQueue([pr({ author: 'dev', draft: true }), pr({ labels: [AP] }), pr()], ctx());
    expect(l.rows.map((r) => r.group)).toEqual(['autopilot', 'autopilot-review', 'others']);
  });
  // @req FR:reactor/queue/groups.unasked
  it("names each reason an Others' PR sits there", () => {
    const approved = pr({ author: 'dev', requested: ['owner'], reviews: [{ author: 'owner', state: 'APPROVED', body: '', commitOid: HEAD }] });
    const none = pr({ author: 'dev' });
    const focus = pr({ repo: 'acme/ftk', url: 'https://github.com/acme/ftk/pull/9', number: 9, author: 'dev', reviews: [] });
    const l = buildQueue([approved, none, focus], ctx({ policy: { focus: ['acme/ftk'] } }));
    expect(Object.fromEntries(l.rows.map((r) => [r.number, r.detail?.why]))).toEqual({ [approved.number]: 'You approved it', [none.number]: 'Does not ask you', 9: 'Focus repo, not yours' });
  });
  // @req FR:reactor/queue/groups.unasked.sort
  it("sorts Others' PRs by repo, then number", () => {
    const mk = (repo: string, n: number) => pr({ repo, number: n, url: `https://github.com/${repo}/pull/${n}`, author: 'dev', draft: true });
    const l = buildQueue([mk('acme/zed', 1), mk('acme/app', 9), mk('acme/app', 2)], ctx());
    expect(l.rows.map((r) => `${r.repo}#${r.number}`)).toEqual(['acme/app#2', 'acme/app#9', 'acme/zed#1']);
  });
  // @req FR:reactor/queue/groups.unasked.exclude
  // @req FR:reactor/queue/policy.show-others
  it("keeps an excluded PR out of Others' PRs, and hides the group when queue.show-others is off", () => {
    const d = pr({ author: 'dev', draft: true });
    const x = pr({ author: 'dev', draft: true, repo: 'acme/secret', url: 'https://github.com/acme/secret/pull/7', number: 7 });
    const on = buildQueue([d, x], ctx({ policy: { excludeRepos: ['acme/secret'] } }));
    expect(on.rows.map((r) => r.number)).toEqual([d.number]);
    expect(on.hiddenPrs).toEqual([{ url: x.url, why: 'excluded' }]);
    const off = buildQueue([d, x], ctx({ policy: { excludeRepos: ['acme/secret'], showOthers: false } }));
    expect(off.rows).toEqual([]);
    expect(off).toMatchObject({ hidden: 2 });
    expect(off.hiddenPrs?.map((h) => h.why)).toEqual(['draft', 'excluded']);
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
    const l = buildQueue([pr({ author: 'dev', draft: true }), pr({ author: 'dev', unread: true, headOid: '' })], ctx({ policy: { showOthers: false } }));
    expect(l).toMatchObject({ hidden: 2, unread: 1 });
    expect('unread' in buildQueue([pr({ author: 'dev', draft: true })], ctx({ policy: { showOthers: false } }))).toBe(false);
  });
  // @req FR:reactor/queue/rows.stalled
  // @req FR:reactor/queue/hidden.count
  it('flags a stalled row with the reason and counts hidden PRs', () => {
    const l = buildQueue([pr({ checks: [{ name: 'ci', state: 'fail' }] }), pr({ author: 'dev', draft: true })], ctx({ policy: { showOthers: false } }));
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
