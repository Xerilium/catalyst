import { describe, expect, it } from 'vitest';
import type { GroupId, QueueRow } from '../src/schema';
import { validActionsOf, doNextOf, blockedLines, noEffectSet } from '../src/valid';
import { effortOf, timeLeft, focusQueue } from '../src/focus';

const row = (n: number, group: GroupId, detail: Partial<NonNullable<QueueRow['detail']>> = {}, o: Partial<QueueRow> = {}): QueueRow => ({
  url: `https://github.com/a/r/pull/${n}`, repo: 'a/r', number: n, title: `PR ${n}`, action: 'approve', reason: '', minutes: 1, collection: 'c', group, ...o, detail: { subject: `PR ${n}`, ...detail },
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
    expect(doNextOf(row(1, 'review'))).toBe('Review and add Autopilot');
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

// @req FR:reactor/decisions/structured.actions.noeffect
describe('a decision the host builds', () => {
  const blocked = row(57, 'sweep', { blockers: { threads: { count: 5, author: 'rev', snippet: 'Fixed in 079c098. Purpose is now…' }, changes: ['rev'], checks: [{ name: 'build', state: 'fail' }], conflict: true } }, { title: 'Add API' });
  it('names each open blocker in one line', () => {
    const lines = blockedLines(blocked);
    expect(lines.join('\n')).toMatch(/5 open threads/);
    expect(lines.join('\n')).toMatch(/build/);
    expect(lines.join('\n')).toMatch(/conflict/i);
    expect(lines.every((l) => !l.includes('\n'))).toBe(true);
  });
  it('has a short question, options that move forward, deep context apart, and no leave-it option', () => {
    const set = noEffectSet('a/r#57', blocked, 'API 57', 'The AI tried to answer 2 threads and pushed nothing.');
    const q = set.questions[0]!;
    expect(q.question.length).toBeLessThan(160);
    expect(q.question).toMatch(/API 57/);
    expect(q.context).toBeTruthy();
    expect(q.options.length).toBeGreaterThanOrEqual(2);
    for (const o of q.options) expect(o.label.toLowerCase()).not.toMatch(/leave it|do nothing/);
    expect(q.options.some((o) => /instruct|tell the ai/i.test(o.label))).toBe(true);
    expect(q.allowOther).toBe(true);
    expect(set.more).toMatch(/pushed nothing/);
    expect(set.action).toBe('assist');
  });
});
