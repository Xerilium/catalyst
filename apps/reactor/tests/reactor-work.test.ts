import { describe, expect, it } from 'vitest';
import type { QueueList, QueueRow } from '@xerilium/catalyst-queue/schema';
import { withReactorWork } from '../src/host/reactor-work';

const NOW = Date.UTC(2026, 11, 21, 12);
const ago = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

const row = (n: number, group: string, detail: Record<string, unknown> = {}): QueueRow => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: `T${n}`, action: 'review', reason: '', minutes: 1, collection: 'C', group, detail }) as never;
const list = (rows: QueueRow[]): QueueList => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows, stalled: 0, hidden: 0 });
const groupOf = (l: QueueList, n: number) => l.rows.find((r) => r.number === n)!;

describe('Queued for AI holds all the work Reactor does or will do', () => {
  // @req FR:reactor/queue/groups.pending.reactor
  // @req FR:reactor/queue/groups.pending.sub
  it('moves each PR Reactor holds into Queued for AI with its subgroup and cause, one subgroup per PR, and leaves the rest where the board put them', () => {
    const rows = [row(1, 'review'), row(2, 'sweep'), row(3, 'unreviewed'), row(4, 'autopilot'), row(5, 'review'), row(6, 'my-wip', { wip: true, wipAt: ago(2) }), row(7, 'my-wip', { agent: 'https://claude.ai/x', updatedAt: ago(3) }), row(8, 'review'), row(9, 'my-wip'), row(10, 'review'), row(11, 'my-wip', { wip: true, wipAt: ago(30) }), row(12, 'my-wip', { agent: 'https://claude.ai/x', updatedAt: ago(30) }), row(13, 'sweep')];
    const out = withReactorWork(list(rows), [
      { key: 'o/r#1', sub: 'running', kind: 'sweep' },
      { key: 'o/r#2', sub: 'checking', kind: 'update-status' },
      { key: 'o/r#3', sub: 'update', kind: 'review', why: 'a run on the PR' },
      { key: 'o/r#4', sub: 'update', kind: 'sweep', why: 'waits for the next look in 3 min' },
      { key: 'o/r#5', sub: 'update', kind: 'review', why: 'Memory 81% of 80%' },
      { key: 'o/r#8', sub: 'update', kind: 'sweep', why: 'waiting for the PR to change' },
      // The same PR twice: the first subgroup in the order wins.
      { key: 'o/r#5', sub: 'update', kind: 'review' },
      { key: 'o/r#9', sub: 'running', kind: 'sweep' },
    ]);
    expect(groupOf(out, 1)).toMatchObject({ group: 'pending', detail: { queued: { sub: 'running', kind: 'sweep' } } });
    expect(groupOf(out, 2).detail!.queued).toMatchObject({ sub: 'checking' });
    expect(groupOf(out, 3).detail!.queued).toEqual({ sub: 'update', kind: 'review', why: 'a run on the PR' });
    expect(groupOf(out, 4).detail!.queued).toMatchObject({ sub: 'update', why: 'waits for the next look in 3 min' });
    expect(groupOf(out, 5).detail!.queued).toMatchObject({ sub: 'update', kind: 'review' });
    expect(groupOf(out, 9).group).toBe('pending');
    expect(groupOf(out, 8).detail!.queued).toMatchObject({ sub: 'update', why: 'waiting for the PR to change' });
    // A WIP label with no Reactor run stays in Your work in progress, fresh or stale, and the row says why.
    expect(groupOf(out, 6)).toMatchObject({ group: 'my-wip', detail: { wipNote: 'WIP label, no Reactor run' } });
    expect(groupOf(out, 11)).toMatchObject({ group: 'my-wip', detail: { wipNote: 'WIP label, no Reactor run' } });
    // An agent session that is not Reactor's is left as it is.
    expect(groupOf(out, 7)).toMatchObject({ group: 'my-wip' });
    expect(groupOf(out, 7).detail!.wipNote).toBeUndefined();
    expect(groupOf(out, 12).group).toBe('my-wip');
    // Not held by Reactor: the PR stays where it was.
    expect(groupOf(out, 10).group).toBe('review');
    // An Autopilot PR with no work stays in its own group.
    expect(groupOf(out, 13).group).toBe('sweep');
    expect(out.rows).toHaveLength(13);
  });
  // @req FR:reactor/queue/groups.pending.autopilot.split
  it('keeps an Autopilot PR with no work in its own group, and marks the one with work approved when it is approved with no blocker', () => {
    const ok = { approved: true };
    const out = withReactorWork(list([
      row(1, 'sweep', ok), row(2, 'sweep', { approved: true, blockers: { conflict: true } }), row(3, 'sweep', {}), row(4, 'sweep', ok),
    ]), [{ key: 'o/r#2', sub: 'update', kind: 'sweep', why: 'starts at the next look' }, { key: 'o/r#4', sub: 'update', kind: 'sweep' }]);
    expect(out.rows.map((r) => r.group)).toEqual(['sweep', 'pending', 'sweep', 'pending']);
    expect(out.rows.filter((r) => r.group === 'pending').map((r) => r.detail!.queued!.approved)).toEqual([false, true]);
  });
  // @req FR:reactor/sweep-driver/queue.rank
  it('lists the rows of Queued for AI in processing order and carries the rank, the origin, and the Autopilot marks', () => {
    const out = withReactorWork(list([row(1, 'review'), row(2, 'sweep', { approved: true }), row(3, 'review')]), [
      { key: 'o/r#1', sub: 'review', kind: 'review', rank: 3, origin: 'auto' },
      { key: 'o/r#2', sub: 'update', kind: 'sweep', rank: 1, origin: 'asked' },
      { key: 'o/r#3', sub: 'update', kind: 'sweep', rank: 2, origin: 'auto' },
    ]);
    expect(out.rows.map((r) => r.number)).toEqual([2, 3, 1]);
    expect(out.rows[0]!.detail!.queued).toMatchObject({ rank: 1, origin: 'asked', autopilot: true, approved: true });
  });
  // @req FR:reactor/queue/groups.others.review
  it('moves an Autopilot PR that waits on a reviewer to Waiting on others > Needs review, also when Reactor holds no work on it, and keeps one Reactor works on in Queued for AI', () => {
    const w = { waitingReview: 'Roland' };
    const gate = { group: 'waiting-review' as const, gate: 'a required reviewer (Roland)' };
    const out = withReactorWork(list([row(1, 'pending', w), row(2, 'pending', w), row(3, 'pending', w), row(4, 'pending', w), row(5, 'pending')]), [
      { key: 'o/r#1', kind: 'sweep', place: gate }, { key: 'o/r#2', kind: 'sweep', place: gate }, { key: 'o/r#3', kind: 'sweep', place: gate },
      { key: 'o/r#4', sub: 'running', kind: 'sweep' }, { key: 'o/r#5', sub: 'update', kind: 'sweep' },
    ]);
    expect(out.rows.map((r) => r.group)).toEqual(['waiting-review', 'waiting-review', 'waiting-review', 'pending', 'pending']);
    expect(groupOf(out, 1).detail).toMatchObject({ waitingReview: 'Roland', gate: 'a required reviewer (Roland)' });
    expect(groupOf(out, 4).detail!.queued).toMatchObject({ sub: 'running' });
  });
  // @req FR:reactor/queue/groups.pending.wip
  it('shows a PR with the WIP label that Reactor holds in Queued for AI > WIP, and leaves the other WIP PRs in their group', () => {
    const out = withReactorWork(list([row(1, 'my-wip', { wip: true, wipAt: ago(2) }), row(2, 'my-wip', { wip: true, wipAt: ago(40) }), row(3, 'my-wip', { wip: true })]), [
      { key: 'o/r#1', sub: 'running', kind: 'sweep' },
      { key: 'o/r#2', sub: 'update', kind: 'review' },
    ]);
    expect(groupOf(out, 1)).toMatchObject({ group: 'pending', detail: { queued: { sub: 'wip', kind: 'sweep' } } });
    expect(groupOf(out, 2)).toMatchObject({ group: 'pending', detail: { queued: { sub: 'wip', kind: 'review' } } });
    expect(groupOf(out, 3).group).toBe('my-wip');
  });
  // @req FR:reactor/queue/groups.changes.replied
  it('keeps an author reply the AI works on in Author replied, and builds no decision for the others', () => {
    const a = { authorReplied: true };
    const out = withReactorWork(list([row(1, 'changes', a), row(2, 'changes', a), row(4, 'changes')]), [{ key: 'o/r#1', sub: 'update', kind: 'review' }]);
    expect(groupOf(out, 1)).toMatchObject({ group: 'pending', detail: { queued: { sub: 'update', kind: 'review' } } });
    expect(groupOf(out, 2).group).toBe('changes');
    expect(groupOf(out, 4).group).toBe('changes');
  });
  // @req FR:reactor/queue/groups.pending.reactor
  it('answers the same list when Reactor holds nothing', () => {
    const l = list([row(1, 'review')]);
    expect(withReactorWork(l, [])).toBe(l);
  });
});

// @req FR:reactor/queue/groups.pending.idle
describe('a row with no work is never in Queued for AI', () => {
  const failed = { blockers: { checks: [{ name: 'Test', state: 'fail' }] }, ci: 'failing', doNext: 'Reactor handles the failed check: Test' };
  it.each([
    ['a failed check', failed, undefined, 'decision', 'The check Test fails'],
    ['a conflict', { blockers: { conflict: true } }, undefined, 'decision', 'conflicts with the base branch'],
    ['open threads', { blockers: { threads: { count: 2 } } }, undefined, 'decision', 'open threads'],
    ['a draft review of the owner', { draftReview: true, blockers: { threads: { count: 2 } } }, undefined, 'draft-review', 'You have a draft review'],
    ['a running check', { ci: 'pending' }, undefined, 'waiting-review', 'Checks are running'],
    ['a reviewer', { waitingReview: 'Roland' }, undefined, 'waiting-review', 'Roland'],
    ['a wait of Reactor', failed, 'cooldown for another 9 min', 'waiting-review', 'cooldown for another 9 min'],
    ['a refused merge', failed, 'Not merged yet: A comment waits for AI to read it', 'decision', 'The check Test fails'],
    ['nothing at all', {}, undefined, 'decision', 'nothing queued'],
  ])('moves a row with %s to who must act, with the cause', (_n, detail, why, group, cause) => {
    const out = withReactorWork(list([row(1, 'pending', detail)]), why ? [{ key: 'o/r#1', why }] : []);
    const d = out.rows[0]!.detail!;
    expect(out.rows[0]!.group).toBe(group);
    expect(d.held).toContain(cause);
    expect(d.doNext).toBe(d.held);
    expect(d.doNext).not.toMatch(/Reactor (handles|fixes|answers)/);
    expect(d.queued).toBeUndefined();
    expect(d.needsMe).toBe(group === 'waiting-review' ? undefined : true);
  });
  it('keeps the rows with work or with a request of the owner, so the count is the queue', () => {
    const out = withReactorWork(list([row(1, 'pending', failed), row(2, 'pending', { pending: { kind: 'comment', at: 'x' } }), row(3, 'pending', failed)]), [{ key: 'o/r#1', sub: 'update', kind: 'sweep' }]);
    expect(out.rows.map((r) => r.group)).toEqual(['pending', 'pending', 'decision']);
  });
});

// @req FR:reactor/sweep-driver/auto.resolve.pass
describe("code asks no question", () => {
  const r = (n: number) => ({ url: "u", repo: "o/r", number: n, title: "T", action: "sweep", reason: "", minutes: 1, collection: "c", group: "sweep", detail: { subject: "T", authorReplied: true, blockers: { threads: { count: 3, author: "rev", snippet: "Fixed in 079c098" } } } }) as never;
  it("builds no decision and no ask for a PR the AI left alone, whatever its comments say", () => {
    const out = withReactorWork({ v: 1, at: "x", user: "u", rows: [r(5), r(6)], stalled: 0, hidden: 0 } as never, [{ key: "o/r#5", why: "waiting for the PR to change" }]);
    for (const row of out.rows) {
      expect(row.group).not.toBe("decision");
      expect(row.detail!.ask).toBeUndefined();
      expect(row.detail!.question).toBeUndefined();
    }
  });
});
