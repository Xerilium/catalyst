import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildQueue } from '../src/queue';
import { GROUP_ORDER, type GroupId } from '../src/schema';
import { ctx, pr } from './helpers';
import { CLAIMS } from './claims-table';

const AP = ['Status: 🤖 Autopilot'] as never;
const thread = { resolved: false, lastAuthor: 'stranger', lastBody: 'x', comments: [{ author: 'stranger', body: 'Why?' }] };
const groupOf = (p: ReturnType<typeof pr>) => buildQueue([p], ctx()).rows[0]!;
const own = { author: 'owner', labels: AP };

// @req FR:reactor/queue/groups.claims
describe('a group says only what the facts say', () => {
  it('never puts the owner own PR in Approved by you, even when another person approved it', () => {
    const r = groupOf(pr({ ...own, reviews: [{ author: 'other', state: 'APPROVED', commitOid: 'abc1234def' }] } as never));
    expect(r.group).not.toBe('waiting');
  });
  it('puts an approved PR of another person that the owner approved in Approved by you', () => {
    const r = groupOf(pr({ author: 'other', requested: ['owner'], reviews: [{ author: 'owner', state: 'APPROVED', commitOid: 'abc1234def' }] } as never));
    expect(r.group).toBe('waiting');
  });
  it('queues an Autopilot PR with open threads for the sweep, never as a wait', () => {
    expect(groupOf(pr({ ...own, threads: Array.from({ length: 71 }, () => thread) } as never)).group).toBe('pending');
  });
  it('queues an Autopilot PR with the Needs: Attention label for the sweep', () => {
    expect(groupOf(pr({ author: 'owner', labels: ['Status: 🤖 Autopilot', 'Needs: Attention'] } as never)).group).toBe('pending');
  });
  it('queues an Autopilot PR whose check waited over an hour, and names no wait', () => {
    const r = groupOf(pr({ ...own, checks: [{ name: 'ci', state: 'pending', startedAt: '2026-11-12T09:00:00Z' }] } as never));
    expect(r.group).toBe('pending');
  });
  it('puts an Autopilot PR whose check just started in Waiting on others, with the gate on the row', () => {
    const r = groupOf(pr({ ...own, checks: [{ name: 'ci', state: 'pending', startedAt: '2026-11-12T11:50:00Z' }] } as never));
    expect(r).toMatchObject({ group: 'waiting-review', detail: { gate: 'a running check' } });
  });
  // @req FR:reactor/queue/groups.handoff
  it('gives a PR that another person is assigned the group its own facts give', () => {
    const r = groupOf(pr({ ...own, assignees: ['other'] } as never));
    expect(r.group).toBe(groupOf(pr(own as never)).group);
  });
});

// @req FR:reactor/queue/groups.claims
describe('the invariant of every group', () => {
  it('holds no row that contradicts the label of its group, on the golden board and on built rows', () => {
    const input = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'boards', 'mixed.facts.json'), 'utf8'));
    const rows = buildQueue(input.facts, ctx({ user: input.user, now: new Date(input.now), policy: input.policy })).rows;
    for (const r of rows) {
      const claim = CLAIMS[r.group as GroupId];
      if (claim) expect(claim(r), `${r.repo}#${r.number} in ${r.group}`).toBe(true);
    }
    expect(GROUP_ORDER).not.toContain('waiting-gate');
    expect(GROUP_ORDER).not.toContain('waiting-other');
  });
});

// @req FR:reactor/queue/groups.claims
describe('the merge state of GitHub', () => {
  const approved = [{ author: 'other', state: 'APPROVED', commitOid: 'abc1234def' }];
  const ready = ['Status: 🤖 Autopilot', 'Status: Ready'];
  it('queues the shape of allyte-api#32 now: approved, Ready, UNSTABLE, a running check', () => {
    const r = groupOf(pr({ author: 'owner', labels: ready, reviews: approved, mergeState: 'UNSTABLE', checks: [{ name: 'lint', state: 'pending', startedAt: '2026-11-12T11:55:00Z' }, { name: 'ci', state: 'pass' }] } as never));
    expect(r.group).toBe('pending');
    expect(r.detail?.mergeState).toBe('UNSTABLE');
  });
  it('queues the shape of allyte-api#36: Needs: Attention, CLEAN, 71 open threads', () => {
    const r = groupOf(pr({ author: 'owner', labels: ['Status: 🤖 Autopilot', 'Needs: Attention'], mergeState: 'CLEAN', threads: Array.from({ length: 71 }, () => thread) } as never));
    expect(r.group).toBe('pending');
  });
  it('queues DIRTY and BEHIND for the agent, and keeps a required running check as a named wait', () => {
    for (const mergeState of ['DIRTY', 'BEHIND']) expect(groupOf(pr({ author: 'owner', labels: ready, reviews: approved, mergeState } as never)).group).toBe('pending');
    const r = groupOf(pr({ author: 'owner', labels: ready, mergeState: 'BLOCKED', checks: [{ name: 'ci', state: 'pending', startedAt: '2026-11-12T11:55:00Z' }] } as never));
    expect(r).toMatchObject({ group: 'waiting-review', detail: { gate: 'a running check' } });
  });
});

// @req FR:reactor/queue/groups.wip.mine
describe('the WIP label of the owner and the runs of Reactor', () => {
  const key = 'acme/app#900';
  const wipPr = (o: Record<string, unknown> = {}) => pr({ number: 900, author: 'owner', labels: ['Status: ✋ WIP'] as never, wipAt: '2026-11-12T11:55:00Z', ...o } as never);
  const rowOf = (c: Parameters<typeof ctx>[0]) => buildQueue([wipPr()], ctx(c)).rows[0]!;
  it('puts the PR in Queued for AI while a run holds it, whatever the label says', () => {
    expect(rowOf({ busy: new Set([key]) }).group).toBe('pending');
  });
  it('puts the PR in Your work in progress when no run holds it', () => {
    expect(rowOf({}).group).toBe('my-wip');
  });
  it('keeps a label the run left on out of Your work in progress for ten minutes after the run ends', () => {
    const runs = new Map([[key, [{ startedAt: '2026-11-12T11:50:00Z', endedAt: '2026-11-12T11:56:00Z' }]]]);
    expect(rowOf({ runs }).group).not.toBe('my-wip');
  });
  it('counts the label as the owner label once the grace is over', () => {
    const runs = new Map([[key, [{ startedAt: '2026-11-12T11:20:00Z', endedAt: '2026-11-12T11:30:00Z' }]]]);
    expect(rowOf({ runs }).group).toBe('my-wip');
  });
  it('counts a label added before the run began as the owner label', () => {
    const runs = new Map([[key, [{ startedAt: '2026-11-12T11:57:00Z', endedAt: '2026-11-12T11:58:00Z' }]]]);
    expect(rowOf({ runs }).group).toBe('my-wip');
  });
});

// @req FR:reactor/queue/valid.author
describe('approve is for the PRs of others, and Autopilot for the PRs of the owner', () => {
  const variants: Record<string, unknown>[] = [
    {}, { draft: true }, { labels: AP }, { reviews: [{ author: 'other', state: 'APPROVED', commitOid: 'abc1234def' }] },
    { threads: [thread] }, { checks: [{ name: 'ci', state: 'failing', startedAt: '2026-11-12T09:00:00Z' }] }, { mergeable: 'CONFLICTING' },
    { labels: ['Status: 🚧 WIP'] }, { assignees: ['other'] }, { labels: AP, reviews: [{ author: 'other', state: 'APPROVED', commitOid: 'abc1234def' }] },
  ];
  const rowsOf = (author: string) => variants.map((v) => groupOf(pr({ author, requested: author === 'owner' ? [] : ['owner'], ...v } as never)));
  const mineRows = rowsOf('owner');
  const otherRows = rowsOf('other');
  it('offers the owner own PR Autopilot, Sweep, and the like, and Review, Loop, and Loop then Autopilot, and never approve or request changes', () => {
    for (const r of mineRows) {
      const v = r.detail?.validActions ?? [];
      expect(v, `${r.group}`).not.toEqual(expect.arrayContaining(['approve']));
      for (const bad of ['approve', 'request-changes'] as const) expect(v, `${r.group} ${bad}`).not.toContain(bad);
      for (const ok of ['review', 'loop'] as const) expect(v, `${r.group} ${ok}`).toContain(ok);
      // @req FR:reactor/queue/valid.loop
      if (r.detail?.applied?.includes('autopilot')) { expect(v).not.toContain('autopilot'); expect(v, r.group).not.toContain('loop-autopilot'); } else { expect(v, r.group).toContain('autopilot'); expect(v, r.group).toContain('loop-autopilot'); }
    }
  });
  it('offers the PR of another person Review, Approve, and Request changes, and never Autopilot', () => {
    for (const r of otherRows) {
      const v = r.detail?.validActions ?? [];
      expect(v, r.group).not.toContain('autopilot');
      for (const bad of ['loop', 'loop-autopilot'] as const) expect(v, `${r.group} ${bad}`).not.toContain(bad);
      for (const ok of ['approve', 'request-changes', 'review'] as const) expect(v, `${r.group} ${ok}`).toContain(ok);
    }
  });
  it('never says Autopilot on a PR of someone else, nor Approve on the PR of the owner, in the phrase of what to do next', () => {
    for (const r of otherRows) expect(r.detail?.doNext ?? '', r.group).not.toMatch(/autopilot/i);
    for (const r of mineRows) expect(r.detail?.doNext ?? '', r.group).not.toMatch(/approve|request changes/i);
  });
  it('keeps the groups of Autopilot to the PRs of the owner and the groups of review to the PRs of others', () => {
    const autopilot = new Set(['autopilot', 'autopilot-approved', 'autopilot-attention', 'autopilot-draft']);
    const review = new Set(['draft-review', 'publish', 'approval', 'review', 'unreviewed', 'recommend-wait']);
    for (const r of mineRows) expect(review.has(r.group as string), `mine in ${r.group}`).toBe(false);
    for (const r of otherRows) expect(autopilot.has(r.group as string), `other in ${r.group}`).toBe(false);
  });
});
