import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildQueue } from '../src/queue';
import { GROUP_ORDER, type GroupId, type QueueRow } from '../src/schema';
import { ctx, pr } from './helpers';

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

/** The claim of each group as a predicate of the row: a group MUST NOT hold a row that its label contradicts. */
const CLAIMS: Partial<Record<GroupId, (r: QueueRow) => boolean>> = {
  waiting: (r) => !r.detail?.mine && !!r.detail?.approved,
  'waiting-other': (r) => !!r.detail?.assignee,
  'waiting-gate': (r) => !!r.detail?.mine && !!r.detail?.autopilot && !r.detail?.draft && !(r.detail?.blockers?.threads || r.detail?.blockers?.checks || r.detail?.blockers?.conflict),
  'waiting-review': (r) => !!r.detail?.waitingReview,
  'autopilot-approved': (r) => !!r.detail?.mine && !!r.detail?.approved,
  pending: () => true,
};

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
