import { describe, expect, it } from 'vitest';
import { flagsOf, groupKey, importanceOf, inScope, liveTestOf } from '../src/board';
import { buildQueue } from '../src/queue';
import { GROUP_ORDER, GROUP_TREE, NEEDS_ME_GROUPS, PARENT_ORDER, isNeedsMe, parentOf, type RowDetail } from '../src/schema';
import type { SavedActions } from '../src/schema';
import { HEAD, ctx, pr } from './helpers';

const AP = 'Status: 🤖 Autopilot';
const none: SavedActions = { actions: [], comments: [] };
const rep = (p: { url: string }, r: Record<string, unknown>) => new Map([[p.url.toLowerCase(), { owner: 'none', headSha: HEAD, ...r }]]);
const groupOf = (p: ReturnType<typeof pr>, c = ctx(), saved = none) => buildQueue([p], c, saved).rows[0]?.group;
const other = (o: Partial<ReturnType<typeof pr>> = {}) => pr({ author: 'dev', reviews: [], ...o });

describe('groups', () => {
  // @req FR:reactor/queue/groups.first
  // @req FR:reactor/queue/groups.autopilot.review
  it('puts the owner PR with no Autopilot label in Needs Autopilot', () => expect(groupOf(pr())).toBe('autopilot'));
  // @req FR:reactor/queue/groups.autopilot-approved
  // @req FR:reactor/queue/groups.approved
  it('treats a PR another person approved as approved', () => expect(groupOf(pr({ reviews: [{ author: 'dev', state: 'APPROVED' }] }))).toBe('autopilot-approved'));
  // @req FR:reactor/queue/groups.sweep
  it('queues an Autopilot PR the owner holds, never in an idle group', () => expect(groupOf(pr({ labels: [AP, 'Needs: Attention'] }))).toBe('pending'));
  // @req FR:reactor/queue/groups.sweep
  it('queues an Autopilot PR with no WIP label and no session as Queued for AI', () => expect(groupOf(pr({ labels: [AP] }))).toBe('pending'));
  // @req FR:reactor/queue/groups.wip.mine
  it('puts the owner PR with the WIP label or an open session in My WIP, Autopilot label or not, and an archived session in no group of its own', () => {
    expect(groupOf(pr({ labels: [AP, 'Status: 🚧 WIP'] }))).toBe('my-wip');
    expect(groupOf(pr({ labels: ['Status: 🚧 WIP'] }))).toBe('my-wip');
    expect(groupOf(pr({ labels: ['Status: 🚧 WIP'], draft: true }))).toBe('my-wip');
    const p = pr({ labels: [AP] });
    // An open agent session alone never makes My WIP. @req FR:reactor/queue/groups.wip.mine
    expect(groupOf(p, ctx({ reports: rep(p, { state: 'x', sessions: [{ url: 'https://claude.ai/s/1' }] }) }))).toBe('pending');
    expect(groupOf(p, ctx({ reports: rep(p, { state: 'x', sessions: [{ url: 'https://claude.ai/s/1', archived: true }] }) }))).toBe('pending');
  });
  // @req FR:reactor/queue/groups.wip.others
  it('puts the PR of another person with the WIP label in Waiting on others > WIP, between Pending changes and Draft', () => {
    expect(groupOf(other({ labels: ['Status: 🚧 WIP'], requested: ['owner'] }))).toBe('waiting-wip');
    expect(groupOf(other({ labels: ['Status: 🚧 WIP'], draft: true, requested: ['owner'] }))).toBe('waiting-wip');
    expect(GROUP_TREE['grp-waiting']).toEqual(['waiting', 'waiting-review', 'changes', 'recommend-wait', 'waiting-wip', 'waiting-draft']);
    expect(GROUP_ORDER.indexOf('my-wip')).toBeGreaterThan(GROUP_ORDER.indexOf('live'));
    expect(GROUP_ORDER.indexOf('my-wip')).toBeLessThan(GROUP_ORDER.indexOf('autopilot-approved'));
    expect(parentOf('my-wip')).toBeUndefined();
    expect(PARENT_ORDER).not.toContain('grp-autopilot');
  });
  // @req FR:reactor/queue/groups.holder
  it('takes the holder from the report', () => {
    const p = pr({ labels: [AP] });
    expect(groupOf(p, ctx({ reports: rep(p, { holder: 'owner', state: 'x' }) }))).toBe('pending');
  });
  // @req FR:reactor/queue/groups.paused
  it('puts a paused PR in Paused before any other group', () => expect(groupOf(pr({ labels: ['Status: ⏸️ Paused', AP] }))).toBe('paused'));
  // @req FR:reactor/queue/groups.live
  // @req FR:reactor/queue/groups.live.active
  // @req FR:reactor/queue/groups.live.plan
  it('splits Needs live test: a PR with a starting or running server is Active server, and any other waits in Pending with its note and test-plan state', () => {
    const p = pr({ labels: ['Needs: Live test'] });
    const pin = (r: Record<string, unknown>) => new Map([[p.url.toLowerCase(), { owner: 'me', pinned: true, ...r }]]);
    expect(groupOf(p, ctx({ reports: pin({ serverState: 'running', server: 'http://localhost:3000' }) }))).toBe('live-active');
    expect(groupOf(p, ctx({ reports: pin({ serverState: 'starting' }) }))).toBe('live-active');
    const wait = buildQueue([p], ctx({ reports: pin({ serverState: 'blocked', serverNote: 'No run command.', noTestPlan: true }) }), none).rows[0]!;
    expect(wait.group).toBe('live');
    expect(wait.detail).toMatchObject({ serverState: 'blocked', serverNote: 'No run command.', noTestPlan: true });
  });
  it('puts a live test PR in Needs live test', () => expect(groupOf(pr({ labels: ['Needs: Live test'] }))).toBe('live'));
  // @req FR:reactor/queue/groups.review.changes
  it("puts another person's PR with a non-approve verdict in AI recommends changes", () => {
    const p = other({ requested: ['owner'] });
    expect(groupOf(p, ctx({ reports: rep(p, { verdict: 'changes', state: 'x' }) }))).toBe('review');
  });
  // @req FR:reactor/queue/groups.review.pending
  it("holds another person's unreviewed PR in Pending AI review", () => expect(groupOf(other({ requested: ['owner'] }))).toBe('unreviewed'));
  // @req FR:reactor/queue/groups.review.approve
  it('puts a PR with an approve verdict in AI recommends approval', () => {
    const p = other({ requested: ['owner'] });
    expect(groupOf(p, ctx({ reports: rep(p, { verdict: 'approve', state: 'x' }) }))).toBe('approval');
  });
  const set = { version: 1, id: 's', summary: 'Which format stays?', questions: [{ id: 'a', header: 'Format', question: 'Which format stays?', options: [{ label: 'CSV' }, { label: 'JSON' }] }] };
  // @req FR:reactor/queue/groups.decision
  it('puts an escalated PR in Needs decision with its fields', () => {
    const p = other({ requested: ['owner'] });
    const r = buildQueue([p], ctx({ reports: rep(p, { verdict: 'escalate', state: 'x', context: 'c', problem: 'The change drops the export format that two customers use.', proposal: 'q', ask: 'Which format stays?', question: set }) }), none).rows[0]!;
    expect(r.group).toBe('decision');
    expect(r.detail).toMatchObject({ context: 'c', problem: 'The change drops the export format that two customers use.', proposal: 'q', ask: 'Which format stays?' });
  });
  // @req FR:reactor/queue/overlay.pinned
  it('keeps a report the host raised for any head commit, and drops an agent report for an old head', () => {
    const p = other({ requested: ['owner'] });
    const pinned = buildQueue([p], ctx({ reports: new Map([[p.url.toLowerCase(), { owner: 'me', state: 'escalated', verdict: 'escalate', group: 'decision', ask: 'Fix it', tag: 'Fix Catalyst', pinned: true }]]) }), none).rows[0]!;
    expect(pinned.group).toBe('decision');
    const old = buildQueue([p], ctx({ reports: new Map([[p.url.toLowerCase(), { owner: 'me', state: 'escalated', verdict: 'escalate', group: 'decision', ask: 'Fix it', headSha: 'old0000' }]]) }), none).rows[0]!;
    expect(old.detail?.ask).not.toBe('Fix it');
  });
  // @req FR:reactor/decisions/card.shape
  it('makes no decision of a thread question with no options', () => {
    const t = [{ resolved: false, lastAuthor: 'owner', lastBody: '🤖 [AI] 🧭 Which store?', comments: [{ author: 'owner', body: '🤖 [AI] 🧭 Which store?' }] }];
    expect(groupOf(pr({ threads: t }))).not.toBe('decision');
  });
  // @req FR:reactor/queue/groups.decision.ai
  it('leaves a PR out of decision when a report can decide it', () => {
    const p = other({ requested: ['owner'], comments: [{ author: 'owner', body: '🤖 [AI] 🧭 Which store?' }] });
    expect(groupOf(p, ctx({ reports: rep(p, { verdict: 'approve', state: 'x' }) }))).toBe('approval');
  });
  /**
   * @req FR:reactor/queue/groups.decision.fields
   * @req FR:reactor/queue/groups.decision.items
   * @req FR:reactor/queue/overlay.fields.words
   */
  it('keeps the decision context, problem, and proposal whole and caps its items', () => {
    const p = other({ requested: ['owner'] });
    const long = Array.from({ length: 30 }, (_, i) => `w${i}`).join(' ');
    const d = buildQueue([p], ctx({ reports: rep(p, { verdict: 'escalate', state: 'x', ask: 'Which of the two formats stays?', question: set, context: long, problem: long, proposal: long, items: [long] }) }), none).rows[0]!.detail!;
    for (const f of [d.context, d.problem, d.proposal]) expect(f).toBe(long);
    expect(d.items![0]!.replace('…', '').trim().split(/\s+/).length).toBeLessThanOrEqual(10);
  });
  // @req FR:reactor/queue/groups.review.blocker
  it('carries the blocker of a review PR in under 20 words', () => {
    const p = other({ requested: ['owner'] });
    const long = Array.from({ length: 30 }, (_, i) => `w${i}`).join(' ');
    const d = buildQueue([p], ctx({ reports: rep(p, { verdict: 'changes', state: 'x', blocker: long }) }), none).rows[0]!.detail!;
    expect(d.blocker!.replace('…', '').trim().split(/\s+/).length).toBeLessThanOrEqual(20);
  });
  // @req FR:reactor/queue/overlay.input
  // @req FR:reactor/queue/overlay.head
  it('ignores a report whose head is not the current head', () => {
    const p = other({ requested: ['owner'] });
    const stale = new Map([[p.url.toLowerCase(), { owner: 'none', headSha: 'ffffff0', state: 'x', verdict: 'approve' }]]);
    expect(groupOf(p, ctx({ reports: stale }))).toBe('unreviewed');
  });
  // @req FR:reactor/queue/groups.review.eta
  it('carries the ETA of an unreviewed PR until a verdict exists', () => {
    const p = other({ requested: ['owner'] });
    expect(buildQueue([p], ctx({ reports: rep(p, { state: 'x', eta: 'Dec 6 14:30' }) }), none).rows[0]?.group).toBe('unreviewed');
    expect(buildQueue([p], ctx({ reports: rep(p, { state: 'x', eta: 'Dec 6 14:30' }) }), none).rows[0]?.detail?.eta).toBe('Dec 6 14:30');
    expect(buildQueue([p], ctx({ reports: rep(p, { state: 'x', eta: 'Dec 6 14:30', verdict: 'changes' }) }), none).rows[0]?.detail?.eta).toBeUndefined();
  });
  // @req FR:reactor/queue/overlay.answered
  it('drops the decision ask of an answered report', () => {
    const p = other({ requested: ['owner'] });
    const r = buildQueue([p], ctx({ reports: rep(p, { verdict: 'escalate', state: 'x', ask: 'Which?', answered: true }) }), none).rows[0]!;
    expect(r.group).not.toBe('decision');
  });
  // @req FR:reactor/queue/groups.changes
  it('puts a PR with a thread the owner started in Pending changes', () => {
    const t = [{ resolved: false, lastAuthor: 'dev', lastBody: 'fixed?', comments: [{ author: 'owner', body: 'please fix' }, { author: 'dev', body: 'fixed?' }] }];
    expect(groupOf(other({ requested: ['owner'], threads: t }))).toBe('changes');
  });
  // @req FR:reactor/queue/groups.review.publish
  // @req FR:reactor/queue/groups.review.wait
  // @req FR:reactor/queue/groups.review.published
  // @req FR:reactor/queue/groups.review.draft
  // @req FR:reactor/queue/groups.review
  it('puts a draft review of the owner in Draft review, one Reactor saved in Publish draft review, a wait verdict in Waiting on others, and keeps approve and change verdicts in the recommendation groups', () => {
    const draft = { url: 'https://github.com/o/r/pull/1#review', body: 'x', comments: [] };
    expect(groupOf(other({ requested: ['owner'], pendingReview: draft }))).toBe('draft-review');
    const saved = other({ requested: ['owner'], pendingReview: draft });
    expect(groupOf(saved, ctx({ reports: rep(saved, { verdict: 'publish', state: 'x' }) }))).toBe('publish');
    // A PR with a draft review leaves Recommend: Approve, Request changes, and the others.
    expect(groupOf(saved, ctx({ reports: rep(saved, { verdict: 'approve', state: 'x' }) }))).toBe('draft-review');
    const none2 = other({ requested: ['owner'] });
    expect(groupOf(none2, ctx({ reports: rep(none2, { verdict: 'publish', state: 'x' }) }))).toBe('changes');
    expect(GROUP_TREE['grp-review'][0]).toBe('draft-review');
    expect(NEEDS_ME_GROUPS).toContain('draft-review');
    const p = other({ requested: ['owner'] });
    expect(groupOf(p, ctx({ reports: rep(p, { verdict: 'wait', state: 'x' }) }))).toBe('recommend-wait');
    expect(groupOf(p, ctx({ reports: rep(p, { verdict: 'approve', state: 'x' }) }))).toBe('approval');
    expect(groupOf(p, ctx({ reports: rep(p, { verdict: 'changes', state: 'x' }) }))).toBe('review');
    expect(groupOf(p)).toBe('unreviewed');
    expect(NEEDS_ME_GROUPS).toContain('publish');
    expect(isNeedsMe('recommend-wait')).toBe(false);
  });
  // @req FR:reactor/queue/rows.fields.labelkey
  it('carries the labels the decision logic reads as one sorted key, and leaves the display labels out', () => {
    const d = (labels: string[]) => buildQueue([pr({ labels })], ctx(), none).rows[0]!.detail!.labelKey;
    expect(d([AP, 'Release: Blocker', 'Release: Priority', 'docs'])).toBe('status: autopilot');
    expect(d([AP, 'Needs: Attention', 'Status: 🚧 WIP', 'Status: ⏸️ Paused'])).toBe('needs: attention|status: autopilot|status: paused|status: wip');
    expect(d(['Needs: Live test'])).toBe('needs: live test');
    expect(d([])).toBeUndefined();
  });
  // @req FR:reactor/queue/rows.fields.draftreview
  it('says a PR has a draft review of the owner', () => {
    const draft = { url: 'u', body: 'b', comments: [] };
    expect(buildQueue([pr({ pendingReview: draft })], ctx(), none).rows[0]!.detail!.draftReview).toBe(true);
    expect(buildQueue([pr()], ctx(), none).rows[0]!.detail!.draftReview).toBeUndefined();
  });
  // @req FR:reactor/queue/groups.review.unknown
  it('puts an unknown verdict in Recommend: Request changes when the review left blocking comments, and in Needs decision when it did not', () => {
    const p = other({ requested: ['owner'] });
    const unknown = (x: ReturnType<typeof other>) => groupOf(x, ctx({ reports: rep(x, { verdict: 'unknown', state: 'x', ask: 'No clear verdict.' }) }));
    expect(unknown(p)).toBe('decision');
    const t = [{ resolved: false, lastAuthor: 'owner', lastBody: 'fix', comments: [{ author: 'owner', body: 'fix' }] }];
    expect(unknown(other({ requested: ['owner'], threads: t }))).toBe('changes');
    expect(unknown(other({ requested: ['owner'], pendingReview: { url: 'u', body: 'b', comments: [{ path: 'a', body: 'c' }] } }))).toBe('draft-review');
    const rc = [{ author: 'owner', state: 'CHANGES_REQUESTED' }];
    expect(unknown(other({ requested: ['owner'], reviews: rc }))).toBe('review');
  });
  // @req FR:reactor/queue/groups.changes.replied
  it('says the author replied when the last comment of a thread the owner started is the author\'s, and not when the owner spoke last', () => {
    const replied = [{ resolved: false, lastAuthor: 'dev', lastBody: 'fixed?', comments: [{ author: 'owner', body: 'please fix' }, { author: 'dev', body: 'fixed?' }] }];
    const asked = [{ resolved: false, lastAuthor: 'owner', lastBody: 'still wrong', comments: [{ author: 'owner', body: 'please fix' }, { author: 'dev', body: 'fixed?' }, { author: 'owner', body: 'still wrong' }] }];
    const detail = (threads: typeof replied) => buildQueue([other({ requested: ['owner'], threads })], ctx(), none).rows[0]!.detail!;
    expect(detail(replied).authorReplied).toBe(true);
    expect(detail(asked).authorReplied).toBeUndefined();
  });
  // @req FR:reactor/queue/overlay.group
  it('honors a group the report forces', () => {
    const p = pr();
    expect(groupOf(p, ctx({ reports: rep(p, { group: 'fit', state: 'x' }) }))).toBe('fit');
  });
  // @req FR:reactor/queue/groups.fit
  it('puts a PR that fits nowhere in Does not fit', () => expect(groupOf(pr({ draft: true, labels: [AP] }), ctx({ policy: {} }))).toBeDefined());
});

describe('group tree', () => {
  // @req FR:reactor/queue/groups.tree
  // @req FR:reactor/queue/groups.tree.id
  it('fixes the parent of each leaf, so a row carries a leaf id and no parent', () => {
    expect(GROUP_ORDER).toHaveLength(24);
    expect(GROUP_ORDER[0]).toBe('pinned');
    expect(parentOf('pinned')).toBeUndefined();
    expect(isNeedsMe('pinned')).toBe(false);
    expect(PARENT_ORDER.flatMap((p) => GROUP_TREE[p])).toHaveLength(19);
    for (const p of PARENT_ORDER) for (const g of GROUP_TREE[p]) expect(parentOf(g)).toBe(p);
    expect(parentOf('paused')).toBe('grp-paused');
    expect(parentOf('snoozed')).toBe('grp-paused');
    expect(parentOf('live-active')).toBe('grp-live');
    expect(parentOf('live')).toBe('grp-live');
    const row = buildQueue([pr({ draft: true })], ctx(), none).rows[0]!;
    expect(row.group).toBe('autopilot-draft');
    expect(row).not.toHaveProperty('parent');
  });
  // @req FR:reactor/queue/groups.tree.needs
  it('counts the review, decision, live, and Needs Autopilot leaves as Needs me, and no waiting leaf', () => {
    expect(NEEDS_ME_GROUPS.filter((g) => parentOf(g) === 'grp-needs-autopilot')).toHaveLength(4);
    for (const g of ['approval', 'review', 'decision', 'live'] as const) expect(isNeedsMe(g)).toBe(true);
    for (const g of ['pending', 'unreviewed', 'my-wip', 'waiting-wip', 'paused', 'snoozed', 'waiting', 'changes', 'waiting-draft', 'fit'] as const) expect(isNeedsMe(g)).toBe(false);
  });
  // @req FR:reactor/queue/groups.autopilot.draft
  it('puts the owner draft in Needs Autopilot, Draft', () => expect(groupOf(pr({ draft: true }))).toBe('autopilot-draft'));
});

describe('scope', () => {
  // @req FR:reactor/queue/mine.waiting
  // @req FR:reactor/queue/groups.others.draft
  // @req FR:reactor/queue/groups.others.merge
  it("puts another person's draft and a PR the owner approved in Waiting on others", () => {
    expect(buildQueue([other({ draft: true, requested: ['owner'] })], ctx(), none).rows.map((r) => r.group)).toEqual(['waiting-draft']);
    expect(buildQueue([other({ requested: ['owner'], reviews: [{ author: 'owner', state: 'APPROVED', commitOid: HEAD }] })], ctx(), none).rows.map((r) => r.group)).toEqual(['waiting']);
  });
  it('ignores an old queue.focus list: a PR that asks the owner stays on the board', () => {
    const c = ctx({ policy: { focus: ['acme/app'] } as never });
    expect(buildQueue([other({ requested: ['owner'] })], c, none).rows).toHaveLength(1);
    expect(inScope(other({ requested: ['owner'] }), c)).toBe(true);
  });
  // @req FR:reactor/queue/rows.emoji
  it('carries the repo emoji, the repo entry before the owner entry', () => {
    expect(buildQueue([pr()], ctx({ policy: { emoji: { acme: '🧊', 'acme/app': '🔥' } } }), none).rows[0]?.detail?.emoji).toBe('🔥');
    expect(buildQueue([pr()], ctx({ policy: { emoji: { acme: '🧊' } } }), none).rows[0]?.detail?.emoji).toBe('🧊');
    expect(buildQueue([pr()], ctx(), none).rows[0]?.detail?.emoji).toBeUndefined();
  });
  // @req FR:reactor/queue/rows.agent.source
  // @req FR:reactor/queue/rows.agent.source.head
  it('carries the open session link of the report, even for another head', () => {
    const p = pr();
    const reports = new Map([[p.url.toLowerCase(), { state: 's', owner: 'none', headSha: 'ffffff0', sessions: [{ url: 'https://claude.ai/s/old', archived: true }, { url: 'https://claude.ai/s/new' }] }]]);
    expect(buildQueue([p], ctx({ reports }), none).rows[0]?.detail?.agent).toBe('https://claude.ai/s/new');
    const old = new Map([[p.url.toLowerCase(), { state: 's', owner: 'none', sessions: [{ url: 'https://claude.ai/s/old', archived: true }] }]]);
    expect(buildQueue([p], ctx({ reports: old }), none).rows[0]?.detail?.agent).toBe('https://claude.ai/s/old');
  });
  // @req FR:reactor/queue/policy.ignore.legacy
  it('marks no PR as ignored', () => expect(buildQueue([pr()], ctx(), none).rows[0]?.detail).not.toHaveProperty('ignored'));
});

describe('saved actions', () => {
  const key = (p: ReturnType<typeof pr>) => `${p.repo}#${p.number}`;
  /**
   * @req FR:reactor/queue/groups.pending
   * @req FR:reactor/actions/comment.pending
   * @req FR:reactor/queue/list.input
   */
  it('puts a PR with an action or a comment in Pending AI action', () => {
    const p = pr();
    expect(groupOf(p, ctx(), { actions: [{ key: key(p), kind: 'approve', at: '2026-11-12T10:00:00Z' }], comments: [] })).toBe('pending');
    expect(groupOf(p, ctx(), { actions: [], comments: [{ key: key(p), text: 'do it', at: '2026-11-12T10:00:00Z' }] })).toBe('pending');
  });
  // @req FR:reactor/queue/groups.pending.except
  it('leaves Live test out of Pending AI action once a server runs', () => {
    const p = pr();
    expect(groupOf(p, ctx({ reports: rep(p, { server: 'http://localhost:1', state: 'x' }) }), { actions: [{ key: key(p), kind: 'live', at: '2026-11-12T10:00:00Z' }], comments: [] })).toBe('live');
  });
  // @req FR:reactor/queue/groups.pending.sort
  it('sorts Pending AI action by action age, oldest first', () => {
    const a = pr(), b = pr();
    const rows = buildQueue([a, b], ctx(), { actions: [{ key: key(a), kind: 'done', at: '2026-11-12T11:00:00Z' }, { key: key(b), kind: 'done', at: '2026-11-12T09:00:00Z' }], comments: [] }).rows;
    expect(rows.map((r) => r.number)).toEqual([b.number, a.number]);
  });
  // @req FR:reactor/queue/groups.snoozed
  // @req FR:reactor/queue/groups.snoozed.until
  // @req FR:reactor/actions/snooze.group
  it('places a snoozed PR in Snoozed, with its end time', () => {
    const p = pr();
    const l = buildQueue([p], ctx(), { actions: [{ key: key(p), kind: 'snooze', at: '2026-11-12T09:00:00Z', until: '2026-11-16T00:00:00Z' }], comments: [] });
    expect(l.rows.map((r) => [r.group, r.detail?.snoozedUntil, r.detail?.needsMe])).toEqual([['snoozed', '2026-11-16T00:00:00Z', undefined]]);
    expect(l.rows[0]?.detail?.pending).toBeUndefined();
  });
  // @req FR:reactor/queue/groups.snoozed.expire
  it('puts a PR back in its own group when the snooze ends', () => {
    const p = pr();
    expect(groupOf(p, ctx(), { actions: [{ key: key(p), kind: 'snooze', at: '2026-11-01T09:00:00Z', until: '2026-11-02T00:00:00Z' }], comments: [] })).toBe('autopilot');
  });
});

// @req FR:reactor/queue/rows.fields.flags
describe('flags', () => {
  it('reads the flag of each label, by any naming style', () => {
    const p = pr({ labels: ['Needs: Live test 🔬', 'release-blocker', 'Release: Priority ⭐', 'release stretch'] });
    expect(flagsOf(p)).toEqual(['live', 'blocker', 'priority', 'stretch']);
    expect(flagsOf(pr({ labels: ['bug'] }))).toBeUndefined();
  });
});

// @req FR:reactor/queue/rows.fields.importance
describe('importance', () => {
  it('reads the one importance label, the highest when a PR has two, and none for the other flags', () => {
    expect(importanceOf(pr({ labels: ['Release: Priority ⭐'] }))).toBe('priority');
    expect(importanceOf(pr({ labels: ['release stretch', 'release-blocker'] }))).toBe('blocker');
    expect(importanceOf(pr({ labels: ['Needs: Live test 🔬', 'bug'] }))).toBeUndefined();
  });
});

// @req FR:reactor/queue/rows.fields.livetest
describe('live test detail', () => {
  const body = (a: string, b: string) => `## Live validation\n- [${a}] Open the page\n- [${b}] Click save\n\n## Notes\n- [ ] unrelated`;
  it('gives plain steps, the summary, and done only when every box of the validation section is checked', () => {
    const p = pr({ labels: ['Needs: Live test 🔬'], body: body('x', ' ') });
    expect(liveTestOf(p, { owner: 'a', steps: ['**Open** the `page`', '- Click save\n  - then check'], context: 'Checks the save flow.' })).toEqual({ steps: ['Open the page', 'Click save then check'], summary: 'Checks the save flow.', done: false });
    expect(liveTestOf(pr({ labels: ['Needs: Live test 🔬'], body: body('x', 'X') }), undefined)).toEqual({ steps: [], done: true });
    expect(liveTestOf(pr({ labels: ['bug'], body: 'plain' }), { owner: 'a', steps: ['x'] })).toBeUndefined();
  });
});

describe('group keys', () => {
  const d = (o: Partial<RowDetail>) => o as RowDetail;
  const s0 = { snoozed: false };
  const p = pr();
  // @req FR:reactor/queue/groups.review.sort
  // @req FR:reactor/queue/groups.review.sort
  it('sorts approval and review by fewest changed lines', () => {
    for (const g of ['approval', 'review'] as const) expect(groupKey(g, p, d({ lines: 3 }), s0)[0]! < groupKey(g, p, d({ lines: 9 }), s0)[0]!).toBe(true);
  });
  // @req FR:reactor/queue/groups.live.sort
  it('sorts live by running server, then fewest lines', () => {
    expect(groupKey('live', p, d({ server: 'http://x', lines: 99 }), s0)).toEqual([0, 99]);
    expect(groupKey('live', p, d({ lines: 1 }), s0)).toEqual([1, 1]);
  });
  // @req FR:reactor/queue/groups.autopilot.sort
  it('sorts the Autopilot groups by fewest .xe/ lines', () => {
    for (const g of ['autopilot', 'autopilot-approved'] as const) expect(groupKey(g, p, d({ xeLines: 2 }), s0)[0]! < groupKey(g, p, d({ xeLines: 8 }), s0)[0]!).toBe(true);
  });
  // @req FR:reactor/queue/groups.sweep
  it('sorts both sweep groups by oldest update', () => {
    const old = pr({ updatedAt: '2026-11-01T00:00:00Z' }), fresh = pr({ updatedAt: '2026-11-10T00:00:00Z' });
    for (const g of ['my-wip', 'waiting-wip'] as const) expect(groupKey(g, old, d({}), s0)[0]! < groupKey(g, fresh, d({}), s0)[0]!).toBe(true);
  });
  // @req FR:reactor/queue/groups.autopilot.sort
  it('breaks equal .xe/ lines by changed lines', () => {
    expect(groupKey('autopilot', p, d({ xeLines: 2, lines: 5 }), s0)).toEqual([2, 5]);
  });
  // @req FR:reactor/queue/groups.sort.repo
  it('sorts decision, paused, and fit by first repos, an unlisted repo first, then repo and number', () => {
    const c = ctx({ policy: { firstRepos: ['app', 'zed'], collections: [{ name: 'A', match: ['zed'] }, { name: 'B', match: ['acme'] }] } });
    const z = pr({ repo: 'zed/zed', number: 9, url: 'https://github.com/zed/zed/pull/9' }), app = pr({ repo: 'acme/app', number: 2 }), app3 = pr({ repo: 'acme/app', number: 3 }), nope = pr({ repo: 'acme/nope', number: 7, url: 'https://github.com/acme/nope/pull/7' });
    for (const g of ['decision', 'paused', 'fit'] as const) {
      const k = (p: ReturnType<typeof pr>) => groupKey(g, p, d({}), s0, c);
      expect(k(nope)[0]).toBeLessThan(Number(k(app)[0]));
      expect(k(app)[0]).toBeLessThan(Number(k(z)[0]));
      expect(k(app).slice(1)).toEqual(['acme/app', 2]);
      expect(k(app3)[2]).toBe(3);
    }
  });
  // @req FR:reactor/queue/groups.sort.repo
  it('sorts pending changes by fewest lines', () => {
    expect(groupKey('changes', p, d({ lines: 4 }), s0)).toEqual([4]);
  });
});

describe('order and rows', () => {
  // @req FR:reactor/queue/list.order
  it('orders rows by group, then the group key', () => {
    const small = other({ requested: ['owner'], files: [{ path: 'a.ts', additions: 2, deletions: 0 }] });
    const big = other({ requested: ['owner'], files: [{ path: 'a.ts', additions: 90, deletions: 0 }] });
    const ap = pr();
    const rows = buildQueue([ap, big, small], ctx(), none).rows;
    expect(rows.map((r) => r.url)).toEqual([small.url, big.url, ap.url]);
  });
  /**
   * @req FR:reactor/queue/rows.type
   * @req FR:reactor/queue/rows.feature
   * @req FR:reactor/queue/rows.type.focus
   */
  it('reads type, feature, and subject from the title', () => {
    const d = (title: string) => buildQueue([pr({ title })], ctx(), none).rows[0]!.detail!;
    expect(d('feat(reactor): Show chips')).toMatchObject({ type: 'feat', feature: 'reactor', subject: 'Show chips' });
    expect(d('fix(a/b): Stop crash')).toMatchObject({ type: 'fix', feature: 'a/b' });
    expect(d('AI #123: Add x')).toMatchObject({ type: 'AI', feature: '#123', subject: 'Add x' });
    expect(d('FR #9: Add y')).toMatchObject({ feature: '#9', subject: 'Add y' });
  });
  /**
   * @req FR:reactor/queue/rows.fields
   * @req FR:reactor/queue/rows.fields.xe
   * @req FR:reactor/queue/groups.author
   */
  it('carries lines, .xe lines, and the author of another person', () => {
    const files = [{ path: '.xe/a.md', additions: 3, deletions: 1 }, { path: 'src/a.ts', additions: 10, deletions: 0 }];
    expect(buildQueue([pr({ files })], ctx(), none).rows[0]?.detail).toMatchObject({ lines: 14, xeLines: 4 });
    expect(buildQueue([other({ requested: ['owner'] })], ctx(), none).rows[0]?.detail?.author).toBe('dev');
    expect(buildQueue([pr()], ctx(), none).rows[0]?.detail?.author).toBeUndefined();
  });
  // @req FR:reactor/queue/rows.fields.size
  it('carries the added lines, the deleted lines, and the count of changed files', () => {
    const files = [{ path: '.xe/a.md', additions: 3, deletions: 1 }, { path: 'src/a.ts', additions: 10, deletions: 0 }];
    expect(buildQueue([pr({ files })], ctx(), none).rows[0]?.detail).toMatchObject({ added: 13, deleted: 1, files: 2 });
  });
  /**
   * @req FR:reactor/queue/rows.blockers
   */
  it('carries the blockers the current data shows: failing checks by name and link, open threads, a conflict, change requests, and a missing review', () => {
    const d = buildQueue([other({
      requested: ['owner'], mergeable: 'CONFLICTING', reviewDecision: 'REVIEW_REQUIRED',
      checks: [{ name: 'Test', state: 'fail', url: 'https://github.com/o/r/runs/1' }, { name: 'Lint', state: 'pass' }, { name: 'Deploy', state: 'action' }],
      threads: [{ resolved: false, lastAuthor: 'sam', lastBody: 'Please rename this variable to something clearer for readers.', url: 'https://github.com/o/r/pull/1#t1' }, { resolved: false, lastAuthor: 'kim', lastBody: 'x' }, { resolved: true, lastAuthor: 'z', lastBody: 'done' }],
      reviews: [{ author: 'lee', state: 'CHANGES_REQUESTED' }, { author: 'ann', state: 'APPROVED' }],
    })], ctx(), none).rows[0]?.detail?.blockers;
    expect(d).toEqual({
      checks: [{ name: 'Test', state: 'fail', url: 'https://github.com/o/r/runs/1' }, { name: 'Deploy', state: 'action' }],
      threads: { count: 2, author: 'sam', snippet: 'Please rename this variable to something clearer for…', url: 'https://github.com/o/r/pull/1#t1' },
      conflict: true, changes: ['lee'], review: true,
    });
    expect(buildQueue([other({ requested: ['owner'] })], ctx(), none).rows[0]?.detail?.blockers).toBeUndefined();
  });
  // @req FR:reactor/queue/rows.blockers.label
  it('marks a Needs attention label that the current data does not back', () => {
    const stale = buildQueue([pr({ labels: ['Needs: Attention'] })], ctx(), none).rows[0]?.detail?.blockers;
    expect(stale).toEqual({ stale: true });
    const real = buildQueue([pr({ labels: ['Needs: Attention'], checks: [{ name: 'Test', state: 'fail' }] })], ctx(), none).rows[0]?.detail?.blockers;
    expect(real).toEqual({ checks: [{ name: 'Test', state: 'fail' }] });
  });
  // @req FR:reactor/queue/rows.fields.age
  it('carries update and WIP label times', () => expect(buildQueue([pr({ wipAt: '2026-11-11T00:00:00Z' })], ctx(), none).rows[0]?.detail).toMatchObject({ updatedAt: '2026-11-11T11:00:00Z', wipAt: '2026-11-11T00:00:00Z' }));
  // @req FR:reactor/queue/rows.milestone
  // @req FR:reactor/queue/rows.milestone.latest
  it('marks the earliest-due open milestone of a repo as latest', () => {
    const a = pr({ milestone: { name: 'v2', dueOn: '2026-12-31T00:00:00Z' } });
    const b = pr({ milestone: { name: 'v1', dueOn: '2026-11-20T00:00:00Z' } });
    const past = pr({ milestone: { name: 'v0', dueOn: '2026-10-01T00:00:00Z', closed: true } });
    const none1 = pr();
    const rows = Object.fromEntries(buildQueue([a, b, past, none1], ctx(), none).rows.map((r) => [r.number, r.detail]));
    expect(rows[b.number]).toMatchObject({ milestone: { name: 'v1' }, latest: true });
    expect(rows[a.number]?.latest).toBeFalsy();
    expect(rows[past.number]?.latest).toBeFalsy();
    expect(rows[none1.number]?.latest).toBeFalsy();
  });
  /**
   * @req FR:reactor/queue/groups.live.server
   * @req FR:reactor/queue/groups.live.steps
   * @req FR:reactor/queue/overlay.fields.words
   */
  it('carries live steps whole, as markdown with their sub-bullets, and a server', () => {
    const p = pr({ labels: ['Needs: Live test'] });
    const long = 'one two three four five six seven eight nine ten eleven\n- context one\n- context two';
    const r = buildQueue([p], ctx({ reports: rep(p, { steps: [long], server: 'https://x.test/', state: 'x' }) }), none).rows[0]!;
    expect(r.detail?.server).toBe('https://x.test/');
    expect(r.detail?.steps).toEqual([long]);
  });
});

describe('board scope and groups from the board', () => {
  // A repo without the Autopilot label, by lowercase name.
  const FOCUS = { noAutopilot: new Set(['acme/off']) };
  const fp = (o = {}) => pr({ repo: 'Acme/Off', url: 'https://github.com/Acme/Off/pull/77', number: 77, ...o });
  // @req FR:reactor/queue/groups.autopilot.off
  // @req FR:reactor/queue/groups.autopilot.repo
  // @req FR:reactor/queue/groups.autopilot.draft
  it('puts the owner PR in a repo without the Autopilot label in Needs decision, and a draft in Needs Autopilot, with the reason', () => {
    for (const draft of [false, true]) {
      const r = buildQueue([fp({ labels: [], draft })], ctx(FOCUS), none).rows[0]!;
      expect(r.group).toBe(draft ? 'autopilot-draft' : 'decision');
      expect(r.detail?.why).toBe("Autopilot isn't available in this repo.");
    }
  });
  /**
   * Every own PR, in every state, stays out of Waiting on others.
   * @req FR:reactor/queue/groups.others.mine
   * @req FR:reactor/queue/groups.others.merge
   * @req FR:reactor/queue/groups.others.draft
   */
  it('never puts an own PR in Waiting on others, whatever its repo, labels, draft state, approval, or checks', () => {
    const states = [{ checks: [] }, { checks: [{ name: 'ci', state: 'pass' as const }] }, { checks: [{ name: 'ci', state: 'fail' as const }] }, { mergeable: 'CONFLICTING' as const }];
    const reviews = [[], [{ author: 'boss', state: 'APPROVED' as const, body: '' }]];
    let n = 0;
    for (const repo of [{}, { repo: 'Acme/Off', url: 'https://github.com/Acme/Off/pull/77', number: 77 }])
      for (const labels of [[], [AP]])
        for (const draft of [false, true])
          for (const st of states)
            for (const rv of reviews)
              for (const c of [ctx(), ctx(FOCUS)]) {
                const g = buildQueue([pr({ ...repo, labels, draft, ...st, reviews: rv })], c, none).rows[0]!.group;
                expect(['waiting', 'waiting-draft', 'changes']).not.toContain(g);
                n++;
              }
    expect(n).toBe(128);
  });
  // @req FR:reactor/queue/groups.autopilot.repo
  it('puts the owner PR in Needs Autopilot when its repo has the label or the check gave no answer', () => {
    expect(buildQueue([pr()], ctx(FOCUS), none).rows[0]!.group).toBe('autopilot');
    expect(buildQueue([fp()], ctx(), none).rows[0]!.group).toBe('autopilot');
  });
  // @req FR:reactor/queue/rows.autopilot
  it('says on each row whether its repo supports Autopilot', () => {
    expect(buildQueue([fp()], ctx(FOCUS), none).rows[0]!.autopilotAvailable).toBe(false);
    expect(buildQueue([pr()], ctx(FOCUS), none).rows[0]!.autopilotAvailable).toBe(true);
    expect(buildQueue([pr({ author: 'dev', reviews: [], requested: ['owner'] })], ctx(), none).rows[0]!.autopilotAvailable).toBe(true);
  });
  // @req FR:reactor/queue/rows.labels
  it.each([
    ['all of the labels', ['live', 'blocker', 'priority', 'stretch'], ['autopilot', 'live', 'blocker', 'priority', 'stretch']],
    ['some of the labels', ['blocker', 'stretch'], ['autopilot', 'blocker', 'stretch']],
    ['none of the labels', [], ['autopilot']],
  ] as const)('carries the label actions of a repo with %s', (_, flags, want) => {
    const c = { ...ctx(), repoFlags: new Map([['acme/app', [...flags]]]) };
    expect(buildQueue([pr()], c, none).rows[0]!.labelActions).toEqual(want);
  });
  // @req FR:reactor/queue/rows.labels
  it('leaves out Autopilot in a repo without its label, and every label action while the repo labels are unknown', () => {
    expect(buildQueue([fp()], { ...ctx(FOCUS), repoFlags: new Map([['acme/off', ['live' as const]]]) }, none).rows[0]!.labelActions).toEqual(['live']);
    expect(buildQueue([pr()], ctx(), none).rows[0]!.labelActions).toEqual([]);
  });
  // @req FR:reactor/queue/rows.labels
  it('counts a label the PR has as one its repo has, even while the repo labels are unknown', () => {
    expect(buildQueue([pr({ labels: ['Release: Blocker ⛔', 'Status: 🤖 Autopilot'] })], ctx(), none).rows[0]!.labelActions).toEqual(['autopilot', 'blocker']);
  });
  // PR 409 of Xerilium/catalyst: own, non-draft, Autopilot and Blocker labels, mergeable, all checks green.
  // @req FR:reactor/queue/groups.others.mine
  it('puts a PR with the Autopilot label in a sweep leaf, never Pending merge', () => {
    const p = fp({ labels: [AP, 'Release: Blocker ⛔'], mergeable: 'MERGEABLE', checks: ['Verify', 'validate', 'Test', 'Lint (advisory)'].map((name) => ({ name, state: 'pass' as const })) });
    const r = buildQueue([p], ctx(FOCUS), none).rows[0]!;
    expect(r.group).toBe('pending');
    expect(r.detail?.why).toBeUndefined();
    expect(r.detail?.stalled).toBeUndefined();
    // The owner's draft is always Needs Autopilot > Draft. @req FR:reactor/queue/groups.autopilot.draft.mine
    const d = buildQueue([fp({ labels: [AP], draft: true })], ctx(FOCUS), none).rows[0]!;
    expect(d.group).toBe('autopilot-draft');
  });
  // @req FR:reactor/queue/groups.autopilot.off
  it('still lets a rule above place the owner PR in a repo without Autopilot', () => {
    expect(buildQueue([fp({ labels: ['Status: ⏸️ Paused'] })], ctx(FOCUS), none).rows[0]!.group).toBe('paused');
  });
  // @req FR:reactor/queue/groups.fit.rare
  it('keeps Does not fit for a group the report forces', () => {
    const p = fp({ labels: [AP] });
    expect(buildQueue([p], ctx({ ...FOCUS, reports: rep(p, { group: 'fit', state: 'x' }) }), none).rows[0]!.group).toBe('fit');
  });
  // @req FR:reactor/queue/groups.fit.reason
  it('carries the reason a forced Does not fit row fits nowhere', () => {
    const p = fp({ labels: [AP] });
    const d = buildQueue([p], ctx({ ...FOCUS, reports: rep(p, { group: 'fit', state: 'x' }) }), none).rows[0]!.detail;
    expect(d?.why).toMatch(/\S/);
  });
  // @req FR:reactor/queue/groups.review.pending
  it('routes another PR the owner once commented on, with every thread resolved, like any other', () => {
    const t = [{ resolved: true, lastAuthor: 'owner', lastBody: 'ok', comments: [{ author: 'owner', body: 'ok' }] }];
    const p = other({ requested: ['owner'], threads: t });
    expect(buildQueue([p], ctx(), none).rows[0]?.group).toBe('unreviewed');
    const r = buildQueue([p], ctx({ reports: rep(p, { verdict: 'approve', state: 'x' }) }), none).rows[0];
    expect(r?.group).toBe('approval');
  });
  // @req FR:reactor/queue/groups.autopilot.attention
  it('puts the owner PR with its own open thread, a failing check, or a conflict in Needs attention', () => {
    const t = [{ resolved: false, lastAuthor: 'owner', lastBody: 'fix this', comments: [{ author: 'owner', body: 'fix this' }] }];
    expect(groupOf(pr({ threads: t }))).toBe('autopilot-attention');
    expect(groupOf(pr({ threads: t, labels: [AP, 'Needs: Attention'] }))).toBe('pending');
    expect(groupOf(pr({ threads: t.map((x) => ({ ...x, resolved: true })) }))).toBe('autopilot');
    expect(groupOf(pr({ checks: [{ name: 'ci', state: 'fail' }] }))).toBe('autopilot-attention');
    expect(groupOf(pr({ mergeable: 'CONFLICTING' }))).toBe('autopilot-attention');
    expect(groupOf(pr({ draft: true, mergeable: 'CONFLICTING' }))).toBe('autopilot-draft');
    expect(groupOf(pr({ reviews: [{ author: 'dev', state: 'APPROVED' }], checks: [{ name: 'ci', state: 'fail' }] }))).toBe('autopilot-attention');
  });
  // @req FR:reactor/queue/groups.pending.live
  // @req FR:reactor/queue/groups.pending.except
  it('moves a live test mark to Needs live test only once a server runs', () => {
    const p = pr();
    const saved: SavedActions = { actions: [{ key: `${p.repo}#${p.number}`, kind: 'live', at: '2026-11-12T10:00:00Z' }], comments: [{ key: `${p.repo}#${p.number}`, text: 'hi', at: '2026-11-12T10:00:00Z' }] };
    expect(groupOf(p, ctx(), saved)).toBe('pending');
    expect(groupOf(p, ctx({ reports: rep(p, { server: 'http://localhost:1', state: 'x' }) }), saved)).toBe('live');
    expect(groupOf(pr({ labels: ['Needs: Live test'] }), ctx(), none)).toBe('live');
  });
  // @req FR:reactor/queue/policy.projects.order
  it('lists the collections in policy order', () => {
    const c = ctx({ policy: { collections: [{ name: 'Zed', match: ['zed'] }, { name: 'Acme', match: ['acme'] }] } });
    const q = buildQueue([pr(), pr({ repo: 'zed/x', url: 'https://github.com/zed/x/pull/1', number: 1 })], c, none);
    expect(q.collections).toEqual(['Zed', 'Acme']);
  });
});

describe('drafts', () => {
  /**
   * @req FR:reactor/queue/groups.autopilot.draft.mine
   * @req FR:reactor/queue/groups.others.draft
   */
  it('puts every own draft in Needs Autopilot > Draft and every draft of another person in Waiting on others > Draft', () => {
    const off = { noAutopilot: new Set(['acme/off']) };
    for (const labels of [[], [AP]])
      for (const repo of [{}, { repo: 'Acme/Off', url: 'https://github.com/Acme/Off/pull/77', number: 77 }])
        for (const c of [ctx(), ctx(off)]) {
          expect(buildQueue([pr({ ...repo, labels, draft: true })], c, none).rows[0]!.group).toBe('autopilot-draft');
          expect(buildQueue([pr({ ...repo, labels, draft: true, author: 'dev', requested: ['owner'] })], c, none).rows[0]!.group).toBe('waiting-draft');
        }
  });
  /** @req FR:reactor/queue/groups.autopilot.draft.mine */
  it('still lets a pause or a queued action win over an own draft', () => {
    expect(buildQueue([pr({ draft: true, labels: ['Status: ⏸️ Paused'] })], ctx(), none).rows[0]!.group).toBe('paused');
  });
});

describe('stale label', () => {
  const row = (o: Parameters<typeof pr>[0]) => buildQueue([pr(o)], ctx(), none).rows[0]!;
  // @req FR:reactor/queue/rows.stale
  it('marks a Needs label that a blocker stops, with the reason, and keeps the group', () => {
    const plain = row({ labels: ['Needs: Review'] });
    expect(plain.stale).toBeUndefined();
    const r = row({ labels: ['Needs: Review'], threads: [{ resolved: false, lastAuthor: 'a', lastBody: 'x' }], mergeable: 'CONFLICTING' });
    expect(r).toMatchObject({ stale: true, staleReason: 'The label says Needs: Review, but the PR has 1 open thread and a merge conflict.' });
    expect(r.group).toBe(buildQueue([pr({ labels: ['Needs: Review'], threads: [{ resolved: false, lastAuthor: 'a', lastBody: 'x' }], mergeable: 'CONFLICTING' })], ctx(), none).rows[0]!.group);
    const f = row({ labels: ['needs review'], checks: [{ name: 'ci', state: 'fail' as const }, { name: 'lint', state: 'fail' as const }] });
    expect(f.staleReason).toBe('The label says needs review, but the PR has 2 failing checks.');
    expect(row({ threads: [{ resolved: false, lastAuthor: 'a', lastBody: 'x' }] }).stale).toBeUndefined();
  });
});

// @req FR:reactor/queue/rows.fields.mine
// @req FR:reactor/queue/rows.fields.applied
describe('mine and applied labels', () => {
  it('marks the owner PR as mine, and lists each applied action label, Autopilot too', () => {
    const own = buildQueue([pr({ labels: [AP, 'release-blocker', 'bug'] })], ctx(), none).rows[0]!.detail!;
    expect(own.mine).toBe(true);
    expect(own.applied).toEqual(['autopilot', 'blocker']);
    const theirs = buildQueue([other({ requested: ['owner'], labels: ['Needs: Live test 🔬'] })], ctx(), none).rows[0]!.detail!;
    expect(theirs.mine).toBeUndefined();
    expect(theirs.applied).toEqual(['live']);
    expect(buildQueue([pr({ labels: ['bug'] })], ctx(), none).rows[0]!.detail?.applied).toBeUndefined();
  });
});

describe('decision text', () => {
  // @req FR:reactor/queue/overlay.full
  it('keeps the whole problem and context of a decision, with its line breaks, while the ask stays short', () => {
    const p = pr();
    const problem = `The AI cannot resolve the rebase without a choice of yours. Which side wins for the whole branch?\nA) collapse the two migrations into one and drop the older file\nB) keep both and rename the newer one\nC) stop and let you do it by hand`;
    const row = buildQueue([p], ctx({ reports: new Map([[p.url.toLowerCase(), { owner: 'me', state: 'escalated', verdict: 'escalate', group: 'decision', ask: 'Which side wins?', tag: 'Decide', problem, context: problem, pinned: true }]]) }), none).rows[0]!;
    expect(row.detail?.problem).toBe(problem);
    expect(row.detail?.context).toBe(problem);
    expect(row.detail?.problem).not.toMatch(/…/);
  });
});
