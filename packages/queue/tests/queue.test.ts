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
  it("drops another person's draft", () => expect(buildQueue([pr({ author: 'dev', draft: true, requested: ['owner'] })], ctx()).rows).toEqual([]));
  // @req FR:reactor/queue/list.group
  // @req FR:reactor/queue/list.action
  it('gives each row one group and one action', () => {
    const l = buildQueue([pr()], ctx());
    expect(l.rows).toHaveLength(1);
    expect(l.rows[0]).toMatchObject({ group: 'autopilot', action: 'autopilot', minutes: 1 });
  });
  // @req FR:reactor/queue/hidden.live
  it('lists a live-validation PR apart from rows', () => {
    const p = pr({ body: '## Live validation\n- [ ] Open it' });
    const l = buildQueue([p], ctx());
    expect(l.rows).toEqual([]);
    expect(l.pendingLive).toEqual([p.url]);
  });
  // @req FR:reactor/queue/hidden.unread
  it('counts a PR whose head read failed apart from other hidden PRs', () => {
    const l = buildQueue([pr({ author: 'dev', draft: true }), pr({ author: 'dev', unread: true, headOid: '' })], ctx());
    expect(l).toMatchObject({ hidden: 2, unread: 1 });
    expect('unread' in buildQueue([pr({ author: 'dev', draft: true })], ctx())).toBe(false);
  });
  // @req FR:reactor/queue/hidden.stalled
  // @req FR:reactor/queue/hidden.count
  it('counts stalled agent work and hidden PRs', () => {
    const l = buildQueue([pr({ checks: [{ name: 'ci', state: 'fail' }] }), pr({ author: 'dev', draft: true })], ctx());
    expect(l).toMatchObject({ stalled: 1, hidden: 1 });
  });
  it('ignores a duplicate PR', () => {
    const p = pr();
    expect(buildQueue([p, p], ctx()).rows).toHaveLength(1);
  });
  it('stamps version, time, and user', () => expect(buildQueue([], ctx())).toEqual({ v: 1, at: NOW.toISOString(), user: 'owner', rows: [], pendingLive: [], stalled: 0, hidden: 0 }));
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
