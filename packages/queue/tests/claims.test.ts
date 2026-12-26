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
  it('puts an Autopilot PR whose check just started in Waiting on a gate', () => {
    const r = groupOf(pr({ ...own, checks: [{ name: 'ci', state: 'pending', startedAt: '2026-11-12T11:50:00Z' }] } as never));
    expect(r.group).toBe('waiting-gate');
  });
  it('puts a PR that another person is assigned in Held by someone, never Approved by you', () => {
    const r = groupOf(pr({ ...own, assignees: ['other'] } as never));
    expect(r.group).toBe('waiting-other');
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
    expect(GROUP_ORDER).toContain('waiting-gate');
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
    expect(r.group).toBe('waiting-gate');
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
  it('puts the PR in My WIP when no run holds it', () => {
    expect(rowOf({}).group).toBe('my-wip');
  });
  it('keeps a label the run left on out of My WIP for ten minutes after the run ends', () => {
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
