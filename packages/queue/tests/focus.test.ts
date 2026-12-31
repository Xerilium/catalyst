import { describe, expect, it } from 'vitest';
import type { GroupId, QueueRow } from '../src/schema';
import { effortOf, focusKey, focusQueue, resumeFocus, RESUME_MS, tierOf, timeLeft, unblockOf, whyLine, waitsOnOwner } from '../src/focus';
import type { FocusSaved } from '../src/schema';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const DAY = 86_400_000;
const row = (n: number, group: GroupId, o: Partial<QueueRow> & { detail?: QueueRow['detail'] } = {}): QueueRow => ({
  url: `https://github.com/a/r${n % 3}/pull/${n}`, repo: `a/r${n % 3}`, number: n, title: `PR ${n}`, action: 'approve', reason: '', minutes: 5, collection: 'c', group,
  ...o, detail: { subject: `PR ${n}`, brief: 'Fine.', verdict: 'approve', ...(o.detail ?? {}) },
});

// @req FR:reactor/focus/queue.set
describe('what waits on the owner', () => {
  it.each(['draft-review', 'publish', 'approval', 'decision', 'live', 'autopilot-approved', 'autopilot'] as GroupId[])('keeps %s', (g) => expect(waitsOnOwner(row(1, g))).toBe(true));
  // @req FR:reactor/focus/queue.set.never
  it.each(['pending', 'paused', 'snoozed', 'my-wip', 'others'] as GroupId[])('never keeps %s', (g) => expect(waitsOnOwner(row(1, g))).toBe(false));
  // @req FR:reactor/focus/queue.set.group
  it('reads the group of a pinned PR from where it came from', () => {
    expect(waitsOnOwner(row(1, 'pinned' as GroupId, { detail: { subject: 's', pinned: true, pinnedFrom: 'approval' } }))).toBe(true);
    expect(waitsOnOwner(row(1, 'pinned' as GroupId, { detail: { subject: 's', pinned: true, pinnedFrom: 'paused' as GroupId } }))).toBe(false);
  });
});

// @req FR:reactor/focus/order.score.tier
describe('tier', () => {
  // @req FR:reactor/focus/order.score.tier.0
  it('is 0 for a blocker, a milestone due in 3 days, or one past due', () => {
    expect(tierOf(row(1, 'approval', { detail: { subject: 's', importance: 'blocker' } }), NOW)).toBe(0);
    expect(tierOf(row(1, 'approval', { detail: { subject: 's', milestone: { name: 'm', dueOn: new Date(NOW + 2 * DAY).toISOString() } } }), NOW)).toBe(0);
    expect(tierOf(row(1, 'approval', { detail: { subject: 's', milestone: { name: 'm', dueOn: new Date(NOW - DAY).toISOString() } } }), NOW)).toBe(0);
  });
  // @req FR:reactor/focus/order.score.tier.1
  // @req FR:reactor/focus/order.score.tier.2
  // @req FR:reactor/focus/order.score.tier.3
  it('is 1 for priority or a milestone within 14 days, 2 for stretch or a later milestone, 3 for none', () => {
    expect(tierOf(row(1, 'approval', { detail: { subject: 's', importance: 'priority' } }), NOW)).toBe(1);
    expect(tierOf(row(1, 'approval', { detail: { subject: 's', milestone: { name: 'm', dueOn: new Date(NOW + 10 * DAY).toISOString() } } }), NOW)).toBe(1);
    expect(tierOf(row(1, 'approval', { detail: { subject: 's', importance: 'stretch' } }), NOW)).toBe(2);
    expect(tierOf(row(1, 'approval', { detail: { subject: 's', milestone: { name: 'm', dueOn: new Date(NOW + 40 * DAY).toISOString() } } }), NOW)).toBe(2);
    expect(tierOf(row(1, 'approval'), NOW)).toBe(3);
  });
  // @req FR:reactor/focus/order.score.age
  // @req FR:reactor/focus/order.score.age.floor
  it('drops one tier for each 3 days waited, to 0', () => {
    const at = (d: number) => row(1, 'approval', { detail: { subject: 's', updatedAt: new Date(NOW - d * DAY).toISOString() } });
    expect([0, 3, 6, 9, 30].map((d) => tierOf(at(d), NOW))).toEqual([3, 2, 1, 0, 0]);
  });
});

// @req FR:reactor/focus/order.score.unblock
describe('unblock value', () => {
  // @req FR:reactor/focus/order.score.unblock.stack
  // @req FR:reactor/focus/order.score.unblock.none
  it('is 2 when the action lets an Autopilot PR merge, 1 when a PR is stacked on it, else 0', () => {
    const a = row(1, 'autopilot-approved');
    const b = row(2, 'approval');
    const c = row(3, 'approval', { detail: { subject: 's', stackedOn: focusKey(b) } });
    expect(unblockOf(a, [a, b, c])).toBe(2);
    expect(unblockOf(b, [a, b, c])).toBe(1);
    expect(unblockOf(c, [a, b, c])).toBe(0);
  });
});

// @req FR:reactor/focus/order.score.effort
describe('effort', () => {
  const q = (n: number, rec: boolean) => ({ version: 1, id: 'q', summary: 's', state: 'open', questions: Array.from({ length: n }, (_, i) => ({ id: `q${i}`, header: 'h', question: '?', options: [{ label: 'A', ...(rec ? { recommended: true } : {}) }, { label: 'B' }] })) });
  // @req FR:reactor/focus/order.score.effort.decision
  it('is the owner minutes, and for a decision the count of questions', () => {
    expect(effortOf(row(1, 'approval', { minutes: 7 }))).toBe(7);
    expect(effortOf(row(1, 'decision', { detail: { subject: 's', question: q(3, false) as never } }))).toBe(3);
  });
  // @req FR:reactor/focus/order.score.effort.decision
  it('caps a decision with a recommended option at 1', () => {
    expect(effortOf(row(1, 'decision', { detail: { subject: 's', question: q(3, true) as never } }))).toBe(1);
  });
});

// @req FR:reactor/focus/order.why
describe('the why line', () => {
  // @req FR:reactor/focus/order.why.parts
  // @req FR:reactor/focus/order.why.unblock
  // @req FR:reactor/focus/order.why.minutes
  it('names the release, the unblock, and the minutes in at most 8 words', () => {
    const r = row(1, 'autopilot-approved', { minutes: 1, detail: { subject: 's', importance: 'blocker' } });
    const c = focusQueue([r], { now: NOW })[0]!;
    expect(c.why).toBe('Blocker · unblocks Autopilot · 1 min');
    expect(c.why.split(/\s+/).filter((w) => w !== '·').length).toBeLessThanOrEqual(8);
  });
  it('names the milestone and the stacked PR', () => {
    const b = row(2, 'approval', { minutes: 2, detail: { subject: 's', milestone: { name: 'Release 1.2', dueOn: new Date(NOW + 10 * DAY).toISOString() } } });
    const c = row(3, 'approval', { detail: { subject: 's', stackedOn: focusKey(b) } });
    expect(focusQueue([b, c], { now: NOW }).find((x) => x.key === focusKey(b))!.why).toBe('Release 1.2 · unblocks a/r0 3 · 2 min');
  });
  it('says nothing of tier 3 but the action and minutes', () => {
    expect(whyLine({ tier: 3, unblock: 0, minutes: 4, action: 'approve' } as never, row(1, 'approval'))).toBe('approve · 4 min');
  });
});

// @req FR:reactor/focus/order.score
describe('the order', () => {
  // @req FR:reactor/focus/order.score.values
  it('orders by tier, then unblock, then effort', () => {
    const rs = [
      row(1, 'approval', { minutes: 1 }),
      row(2, 'approval', { minutes: 9, detail: { subject: 's', importance: 'blocker' } }),
      row(3, 'autopilot-approved', { minutes: 5, detail: { subject: 's', importance: 'blocker' } }),
      row(4, 'approval', { minutes: 2, detail: { subject: 's', importance: 'blocker' } }),
    ];
    expect(focusQueue(rs, { now: NOW }).map((c) => c.row.number)).toEqual([3, 4, 2, 1]);
  });
  it('leaves out what does not wait on the owner', () => {
    expect(focusQueue([row(1, 'pending'), row(2, 'approval')], { now: NOW }).map((c) => c.row.number)).toEqual([2]);
  });
  // @req FR:reactor/focus/order.mix
  it('puts no more than 2 cards of one repo in a row while another repo of the same tier waits', () => {
    const rs = [1, 2, 3, 4].map((i) => row(i * 3, 'approval', { minutes: i })).concat([row(1, 'approval', { minutes: 9 })]);
    const repos = focusQueue(rs, { now: NOW }).map((c) => c.row.repo);
    expect(repos.slice(0, 3).filter((r) => r === repos[0]).length).toBeLessThanOrEqual(2);
  });
  // @req FR:reactor/focus/order.quick
  it('puts one-click cards first at equal tier and unblock', () => {
    const rs = [row(1, 'approval', { minutes: 1 }), row(2, 'decision', { minutes: 1, detail: { subject: 's', question: { version: 1, id: 'q', summary: 's', state: 'open', questions: [{ id: 'a', header: 'h', question: '?', options: [{ label: 'A', recommended: true }] }] } as never } })];
    expect(focusQueue(rs, { now: NOW })[0]!.quick).toBe(true);
  });
  // @req FR:reactor/focus/order.steer
  it('keeps pinned cards first, at most 3', () => {
    const rs = [1, 2, 3, 4, 5].map((i) => row(i, 'approval', { minutes: i }));
    const q = focusQueue(rs, { now: NOW, pinned: [focusKey(rs[4]!), focusKey(rs[3]!), focusKey(rs[2]!), focusKey(rs[1]!)] });
    expect(q.slice(0, 3).map((c) => c.row.number)).toEqual([5, 4, 3]);
  });
  // @req FR:reactor/focus/order.steer.skip
  it('puts skipped cards last and leaves out done ones', () => {
    const rs = [1, 2, 3].map((i) => row(i, 'approval', { minutes: i }));
    const q = focusQueue(rs, { now: NOW, skipped: [focusKey(rs[0]!)], done: [focusKey(rs[1]!)] });
    expect(q.map((c) => c.row.number)).toEqual([3, 1]);
  });
  // @req FR:reactor/focus/order.steer.next
  // @req FR:reactor/focus/batch.box.skip
  // @req FR:reactor/focus/batch.box.stop
  it('puts a chosen card after the current one', () => {
    const rs = [1, 2, 3].map((i) => row(i, 'approval', { minutes: i }));
    const q = focusQueue(rs, { now: NOW, current: focusKey(rs[0]!), next: focusKey(rs[2]!) });
    expect(q.map((c) => c.row.number)).toEqual([1, 3, 2]);
  });
});

// @req FR:reactor/focus/batch.quick
describe('modes', () => {
  const rs = [1, 2, 5, 3, 10].map((m, i) => row(i + 1, 'approval', { minutes: m }));
  it('quick keeps cards of 2 minutes or less', () => {
    expect(focusQueue(rs, { now: NOW, mode: 'quick' }).map((c) => c.minutes)).toEqual([1, 2]);
  });
  // @req FR:reactor/focus/batch.box
  it('a box fills with cards that fit, skips one that does not, and stops at the box', () => {
    const q = focusQueue(rs, { now: NOW, mode: 'box', boxMinutes: 6 });
    expect(q.map((c) => c.minutes)).toEqual([1, 2, 3]);
    expect(q.reduce((n, c) => n + c.minutes, 0)).toBeLessThanOrEqual(6);
  });
  // @req FR:reactor/focus/batch.box.used
  it('counts the effort of the done cards against the box', () => {
    const q = focusQueue(rs, { now: NOW, mode: 'box', boxMinutes: 6, usedMin: 3 });
    expect(q.map((c) => c.minutes)).toEqual([1, 2]);
    expect(focusQueue(rs, { now: NOW, mode: 'box', boxMinutes: 6, usedMin: 6 })).toEqual([]);
  });
  // @req FR:reactor/focus/batch.rest
  it('counts the cards a mode leaves out as the rest', () => {
    expect(focusQueue(rs, { now: NOW, mode: 'quick' }).length + 3).toBe(5);
  });
});

// @req FR:reactor/focus/progress.line
describe('time left', () => {
  it('sums the effort of the cards not done', () => {
    const q = focusQueue([1, 2, 3].map((i) => row(i, 'approval', { minutes: i })), { now: NOW });
    expect(timeLeft(q, 1)).toBe(5);
  });
});

// @req FR:reactor/focus/order.stable
describe('stability', () => {
  it('gives the same order for the same input', () => {
    const rs = [3, 1, 2].map((i) => row(i, 'approval', { minutes: 1 }));
    expect(focusQueue(rs, { now: NOW }).map((c) => c.key)).toEqual(focusQueue([...rs].reverse(), { now: NOW }).map((c) => c.key));
  });
});

// @req NFR:reactor/focus/fast
describe('speed', () => {
  it('scores 1,000 PRs within 200 ms', () => {
    const rs = Array.from({ length: 1000 }, (_, i) => row(i + 1, 'approval', { minutes: i % 9 }));
    const t = Date.now();
    focusQueue(rs, { now: NOW });
    expect(Date.now() - t).toBeLessThan(200);
  });
});

// @req FR:reactor/focus/enter.resume
describe('resume', () => {
  const saved = (o: Partial<FocusSaved> = {}): FocusSaved => ({ on: true, mode: 'all', current: 'a/r#1', skipped: ['a/r#2'], snoozed: [], done: [], pinned: [], usedMin: 0, startedAt: new Date(NOW).toISOString(), spentMs: 0, savedAt: new Date(NOW).toISOString(), ...o });
  // @req FR:reactor/focus/enter.resume.card
  it('keeps the saved walkthrough for the same scope', () => {
    expect(resumeFocus(saved(), undefined, NOW + 1000)?.current).toBe('a/r#1');
    expect(resumeFocus(saved({ scope: { group: 'decision' } }), { group: 'decision' }, NOW)?.skipped).toEqual(['a/r#2']);
  });
  // @req FR:reactor/focus/enter.resume.scope
  it('drops a walkthrough of another scope', () => {
    expect(resumeFocus(saved({ scope: { group: 'decision' } }), { group: 'approval' }, NOW)).toBeUndefined();
    expect(resumeFocus(saved(), { group: 'approval' }, NOW)).toBeUndefined();
    // @req FR:reactor/focus/enter.button.menu
    expect(resumeFocus(saved({ scope: { all: true } }), { all: true }, NOW)).toBeDefined();
    expect(resumeFocus(saved({ scope: { all: true } }), undefined, NOW)).toBeUndefined();
    expect(resumeFocus(saved({ scope: { keys: ['a/r#1', 'a/r#2'] } }), { keys: ['a/r#2', 'a/r#1'] }, NOW)).toBeDefined();
  });
  // @req FR:reactor/focus/enter.resume.expire
  it('drops a walkthrough idle for 12 hours', () => {
    expect(resumeFocus(saved(), undefined, NOW + RESUME_MS)).toBeDefined();
    expect(resumeFocus(saved(), undefined, NOW + RESUME_MS + 1)).toBeUndefined();
  });
});

// @req FR:reactor/focus/card.task.key
describe('the key of a suggested task card', () => {
  it('is the id of the follow-up, so two tasks of one repo are two cards', () => {
    const task = (id: string) => ({ repo: 'o/a', number: 0, group: 'decision', title: id, url: '', minutes: 1, action: 'decide', reason: '', collection: '', followup: { id } }) as never;
    expect(focusKey(task('x1'))).toBe('followup:x1');
    const q = focusQueue([task('x1'), task('x2')], { now: 0, skipped: ['followup:x1'] });
    expect(q.map((c) => c.key)).toEqual(['followup:x2', 'followup:x1']);
  });
});
