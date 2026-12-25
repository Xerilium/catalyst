import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildQueue } from '../src/queue';
import { BARE_WORDS, cardOf, cardTitle, isBare } from '../src/card';
import { HEAD, ctx, pr } from './helpers';

const bare = { owner: 'me', state: 'escalated', verdict: 'escalate', headSha: HEAD, ask: 'escalate', why: 'escalate', tag: 'escalate', proposal: 'escalate', problem: 'escalate' } as never;
const reportFor = (p: ReturnType<typeof pr>) => ctx({ reports: new Map([[p.url.toLowerCase(), bare]]) });
const thread = { resolved: false, lastAuthor: 'stranger', lastBody: 'x', comments: [{ author: 'stranger', body: 'Why is this needed here?' }] };

// @req FR:reactor/decisions/quality.card
describe('the decision card', () => {
  it('never shows a bare verdict: with a fact it asks a specific question with verb-led actions', () => {
    const p = pr({ author: 'owner', threads: [thread, thread] } as never);
    const row = buildQueue([p], reportFor(p)).rows[0]!;
    expect(row.group).toBe('decision');
    const c = row.detail!.card!;
    expect(c.question).toMatch(/^What should happen with .*, with 2 open threads.*\?$/);
    expect(c.cause).toMatch(/2 open threads/);
    expect(row.reason).toBe(c.question);
    expect(c.actions.length).toBeGreaterThanOrEqual(2);
    for (const a of c.actions) expect(a).toMatch(/^[A-Z][a-z]+ /);
    for (const line of [c.title, c.question, c.cause, ...c.actions]) expect(isBare(line), line).toBe(false);
  });
  it('sends a review that escalated with no reason and no fact back to be reviewed, never as a card', () => {
    const p = pr({ author: 'owner' } as never);
    const row = buildQueue([p], reportFor(p)).rows[0]!;
    expect(row.group).not.toBe('decision');
    expect(row.detail?.card).toBeUndefined();
    expect(row.reason).toBe('The AI review gave no reason. It needs a clearer review.');
  });
  it('uses the reasoning of the review when it has substance', () => {
    const p = pr({ author: 'owner' } as never);
    const c = ctx({ reports: new Map([[p.url.toLowerCase(), { ...(bare as object), problem: 'The change drops the export format that two customers depend on.' } as never]]) });
    const row = buildQueue([p], c).rows[0]!;
    expect(row.group).toBe('decision');
    expect(row.detail!.card!.cause).toMatch(/export format/);
  });
  it('titles a card with the PR, never a bare word', () => {
    expect(cardTitle({ repo: 'o/r', number: 3, title: 'escalate', detail: { subject: 'escalate' } })).toBe('o/r #3');
    expect(cardTitle({ repo: 'o/r', number: 3, title: 'Add export', detail: { subject: 'escalate' } })).toBe('Add export');
    expect(cardOf('x', { subject: 'x' } as never, 'o/r#3')).toBeUndefined();
  });
});

// @req FR:reactor/decisions/quality.invariant
describe('no bare word on the board', () => {
  it('shows no row title, reason, or card line that is a bare word, for the golden board and for bare reports', () => {
    const input = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'boards', 'mixed.facts.json'), 'utf8'));
    const rows = [
      ...buildQueue(input.facts, ctx({ user: input.user, now: new Date(input.now), policy: input.policy })).rows,
      ...[pr({ author: 'owner', threads: [thread] } as never), pr({ author: 'owner' } as never), pr({ author: 'stranger', requested: ['owner'] } as never)].flatMap((p) => buildQueue([p], reportFor(p)).rows),
    ];
    expect(rows.length).toBeGreaterThan(3);
    for (const r of rows) {
      const lines = [r.title, r.reason, r.detail?.subject, r.detail?.ask, r.detail?.card?.title, r.detail?.card?.question, r.detail?.card?.cause, ...(r.detail?.card?.actions ?? [])].filter((x): x is string => !!x);
      for (const l of lines) expect(BARE_WORDS.test(l.trim()), `${r.repo}#${r.number}: ${l}`).toBe(false);
    }
  });
});

describe('stock lines', () => {
  it('are no reasoning: a review that only says it needs a decision has no card', () => {
    expect(cardOf('Add export', { subject: 'Add export', why: 'The AI review needs your decision.' } as never, 'o/r#1')).toBeUndefined();
  });
});

describe('bare tag and ask', () => {
  it('fall back to the default tag and no ask, never the bare word', () => {
    const p = pr({ author: 'owner', threads: [thread] } as never);
    const d = buildQueue([p], reportFor(p)).rows[0]!.detail!;
    expect(d.tag).toBe('Decide');
    expect(d.ask).toBeUndefined();
  });
});

describe('the next step phrase', () => {
  it('is never the bare verdict', async () => {
    const { doNextOf } = await import('../src/valid');
    expect(doNextOf({ group: 'decision', detail: { verdict: 'escalate' } } as never)).not.toMatch(/^escalate/i);
    expect(doNextOf({ group: 'decision', detail: { verdict: 'Safe to approve. More.' } } as never)).toBe('Safe to approve');
  });
});
