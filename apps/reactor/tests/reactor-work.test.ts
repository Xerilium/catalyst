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
      { key: 'o/r#8', sub: 'update', kind: 'sweep', why: 'parked until the PR changes' },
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
    expect(groupOf(out, 8).detail!.queued).toMatchObject({ sub: 'update', why: 'parked until the PR changes' });
    // A WIP label with no Reactor run stays in My WIP, fresh or stale, and the row says why.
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
    const out = withReactorWork(list([row(1, 'sweep', w), row(2, 'sweep', w), row(3, 'sweep', w), row(4, 'sweep', w), row(5, 'sweep')]), [
      { key: 'o/r#4', sub: 'running', kind: 'sweep' },
    ]);
    expect(out.rows.map((r) => r.group)).toEqual(['waiting-review', 'waiting-review', 'waiting-review', 'pending', 'sweep']);
    expect(groupOf(out, 1).detail).toMatchObject({ waitingReview: 'Roland' });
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
  it('moves an author reply to Needs decision when the AI could not handle it or nobody answered it, with the reason, and keeps one the AI works on in Author replied', () => {
    const a = { authorReplied: true };
    const out = withReactorWork(list([row(1, 'changes', a), row(2, 'changes', a), row(3, 'changes', a), row(4, 'changes')]), [
      { key: 'o/r#1', sub: 'update', kind: 'review' },
      { key: 'o/r#2', escalate: 'The AI could not answer the reply, and stopped trying.' },
    ]);
    expect(groupOf(out, 1)).toMatchObject({ group: 'pending', detail: { queued: { sub: 'update', kind: 'review' } } });
    expect(groupOf(out, 2)).toMatchObject({ group: 'decision', detail: { ask: 'The AI could not answer the reply, and stopped trying.', tag: 'Decide' } });
    expect(groupOf(out, 3)).toMatchObject({ group: 'decision', detail: { ask: 'The author replied and nobody answered.' } });
    expect(groupOf(out, 4).group).toBe('changes');
  });
  // @req FR:reactor/queue/groups.pending.reactor
  it('answers the same list when Reactor holds nothing', () => {
    const l = list([row(1, 'review')]);
    expect(withReactorWork(l, [])).toBe(l);
  });
});

// @req FR:reactor/decisions/structured.actions.reply
describe('an escalated or parked PR is a structured question', () => {
  it('gets a reply set, or the options of its text, with the comment as the effect', () => {
    const l = list([row(2, 'sweep'), row(3, 'sweep')]);
    const out = withReactorWork(l, [{ key: 'o/r#2', escalate: 'The AI stopped. Should it try a different way?' }, { key: 'o/r#3', escalate: 'Pick one. A) rebase B) merge; I recommend A because it is clean. Which one?' }]);
    const a = out.rows.find((r) => r.number === 2)!.detail!.question!;
    expect(a.action).toBe('comment');
    expect(a.questions[0]!.options.map((o) => o.label)).toEqual(['Reply to the AI', 'I will handle it myself']);
    const b = out.rows.find((r) => r.number === 3)!.detail!.question!;
    expect(b.action).toBe('comment');
    expect(b.questions[0]!.options).toHaveLength(2);
    expect(b.questions[0]!.options[0]!.recommended).toBe(true);
  });
});

// @req FR:reactor/decisions/structured.actions.noeffect
describe('a run that changed nothing', () => {
  it('becomes a decision that names the blockers, keeps the deep context apart, and never offers to leave it', () => {
    const r = { url: 'u', repo: 'o/r', number: 5, title: 'T', action: 'sweep', reason: '', minutes: 1, collection: 'c', group: 'sweep', detail: { subject: 'T', blockers: { threads: { count: 3, author: 'rev' }, checks: [{ name: 'build', state: 'fail' }] } } } as never;
    const out = withReactorWork({ v: 1, at: 'x', user: 'u', rows: [r], stalled: 0, hidden: 0 } as never, [{ key: 'o/r#5', decide: 'no-effect', label: 'Docs 5', tried: 'The AI replied to 3 threads.' }]);
    const row = out.rows[0]!;
    expect(row.group).toBe('decision');
    const q = row.detail!.question!.questions[0]!;
    expect(q.question).toMatch(/Docs 5 is still blocked: 3 open threads/);
    expect(q.context).toMatch(/build/);
    expect(row.detail!.moreContext).toBe('The AI replied to 3 threads.');
    expect(q.options.map((o) => o.label.toLowerCase()).join()).not.toMatch(/leave it|do nothing/);
  });
});
