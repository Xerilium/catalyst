import { describe, expect, it } from 'vitest';
import type { GroupId, QueueRow } from '../src/schema';
import { validActionsOf, doNextOf, withValid } from '../src/valid';
import { effortOf, timeLeft, focusQueue } from '../src/focus';

const row = (n: number, group: GroupId | 'sweep', detail: Partial<NonNullable<QueueRow['detail']>> = {}, o: Partial<QueueRow> = {}): QueueRow => ({
  url: `https://github.com/a/r/pull/${n}`, repo: 'a/r', number: n, title: `PR ${n}`, action: 'approve', reason: '', minutes: 1, collection: 'c', group: group as GroupId, ...o, detail: { subject: `PR ${n}`, ...detail },
});

// @req FR:reactor/queue/valid.actions
describe('the valid actions of a PR', () => {
  it('never offers approve or request changes on a PR the owner wrote, and always offers snooze', () => {
    const own = validActionsOf(row(1, 'review', { mine: true }));
    expect(own).not.toContain('approve');
    expect(own).not.toContain('request-changes');
    expect(own).toContain('snooze');
    const other = validActionsOf(row(2, 'review', { mine: false }));
    expect(other).toEqual(expect.arrayContaining(['approve', 'request-changes', 'snooze']));
  });
  // @req FR:reactor/queue/valid.loop
  it('offers Review on both kinds of PR, Loop only on the PR of the owner, and Loop then Autopilot only while Autopilot is off', () => {
    const own = validActionsOf(row(1, 'review', { mine: true }));
    expect(own).toEqual(expect.arrayContaining(['review', 'loop', 'loop-autopilot']));
    const other = validActionsOf(row(2, 'review', { mine: false }));
    expect(other).toContain('review');
    expect(other).not.toContain('loop');
    expect(other).not.toContain('loop-autopilot');
    const on = validActionsOf(row(3, 'review', { mine: true, applied: ['autopilot'] }));
    expect(on).toContain('loop');
    expect(on).not.toContain('loop-autopilot');
  });
  it('offers autopilot on a draft too, and never on a PR that has it on', () => {
    expect(validActionsOf(row(3, 'autopilot-draft', { mine: true, draft: true }))).toContain('autopilot');
    expect(validActionsOf(row(4, 'review', { mine: true, applied: ['autopilot'] }))).not.toContain('autopilot');
  });
});

// @req FR:reactor/queue/rows.doNext
describe('the phrase of what to do', () => {
  it('is always a plain phrase, never empty and never no recommendation', () => {
    for (const g of ['review', 'approval', 'decision', 'autopilot', 'publish', 'live'] as GroupId[]) {
      const p = doNextOf(row(1, g, { mine: g === 'autopilot' }));
      expect(p.length).toBeGreaterThan(3);
      expect(p.toLowerCase()).not.toContain('no recommendation');
    }
    expect(doNextOf(row(1, 'review'))).toBe('Review it, then approve or request changes');
  });
});

// @req FR:reactor/queue/rows.estimate
describe('the time estimate', () => {
  it('is at least one whole minute and grows with threads and files', () => {
    expect(effortOf(row(1, 'approval', {}, { minutes: 0 }))).toBe(1);
    const small = effortOf(row(2, 'review', { files: 2 }, { minutes: 1 }));
    const big = effortOf(row(3, 'review', { files: 40, blockers: { threads: { count: 6 } } }, { minutes: 1 }));
    expect(big).toBeGreaterThan(small);
    expect(Number.isInteger(big)).toBe(true);
  });
  it('sums the whole minutes of the cards that are left', () => {
    const cards = focusQueue([row(1, 'approval'), row(2, 'approval', { files: 20, blockers: { threads: { count: 2 } } }), row(3, 'approval')], { now: Date.parse('2026-12-20T12:00:00Z') });
    expect(timeLeft(cards, 0)).toBe(cards.reduce((n, c) => n + c.minutes, 0));
    expect(cards.every((c) => Number.isInteger(c.minutes) && c.minutes >= 1)).toBe(true);
  });
});

// @req FR:reactor/queue/rows.review
describe('the review card of a PR', () => {
  it('carries the brief, the verdict, all the concerns in order with their total, and the size', () => {
    const r = withValid(row(1, 'review', { why: 'Adds the export route. It reuses the queue reader.', verdict: 'approve', items: ['a.ts:3 no test', 'b.ts:9 name', 'c.ts:1 typo', 'd.ts:2 style'], files: 4, added: 30, deleted: 2 }));
    expect(r.detail).toMatchObject({ brief: 'Adds the export route. It reuses the queue reader.', concerns: ['a.ts:3 no test', 'b.ts:9 name', 'c.ts:1 typo', 'd.ts:2 style'], concernsTotal: 4, size: { files: 4, added: 30, deleted: 2 } });
    expect(r.detail!.preparing).toBeUndefined();
  });
  it('says the review is being prepared when a waiting review has no brief, and never for other rows', () => {
    expect(withValid(row(2, 'review')).detail!.preparing).toBe(true);
    expect(withValid(row(3, 'sweep')).detail!.preparing).toBeUndefined();
  });
});

// @req FR:reactor/sweep-driver/brief.model
describe('the brief model', () => {
  it('is the setting, else the smallest model', async () => {
    const { briefModel } = await import('../src/settings');
    expect(briefModel({})).toBe('haiku');
    expect(briefModel({ 'queue.briefModel': 'sonnet' })).toBe('sonnet');
    expect(briefModel({ 'queue.briefModel': 'bad value; rm' })).toBe('haiku');
  });
});

// @req FR:reactor/queue/rows.review
describe('the review object for Focus', () => {
  it('names the verdict, the concerns with file and line, and the size', () => {
    const r = withValid(row(1, 'review', { why: 'Adds a route.', verdict: 'Request changes: a.ts needs a test', items: ['a.ts:3 no test', 'general note'], files: 2, added: 10, deleted: 1 }));
    expect(r.detail!.review).toEqual({ brief: 'Adds a route.', verdict: 'request-changes', concerns: [{ text: 'no test', file: 'a.ts', line: 3 }, { text: 'general note' }], concernsTotal: 2, size: '+10 -1, 2 files' });
  });

  // @req FR:reactor/queue/valid.actions.run-now
  it('offers run-now only on a PR that waits in the queue for the AI', () => {
    expect(validActionsOf(row(1, 'pending', { queued: { sub: 'review' } }))).toContain('run-now');
    expect(validActionsOf(row(2, 'pending', { queued: { sub: 'update' } }))).toContain('run-now');
    for (const sub of ['running', 'checking', 'wip'] as const) expect(validActionsOf(row(3, 'pending', { queued: { sub } }))).not.toContain('run-now');
    expect(validActionsOf(row(4, 'review'))).not.toContain('run-now');
  });
});

describe('the next step of a row with a fix button', () => {
  // @req FR:reactor/queue/rows.doNext.fix
  it('is the ask of the row', () => {
    const r = { group: 'decision', detail: { subject: 's', cta: 'Retry', ask: 'Run the command, then select Retry', verdict: 'escalate' } } as never;
    expect(doNextOf(r)).toBe('Run the command, then select Retry');
  });
});
