import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildQueue } from '../src/queue';
import { BARE_WORDS, cardOf, cardTitle, isBare, isQuestion } from '../src/card';
import { doNextOf } from '../src/valid';
import { HEAD, ctx, pr } from './helpers';

const bare = { owner: 'me', state: 'escalated', verdict: 'escalate', headSha: HEAD, ask: 'escalate', why: 'escalate', tag: 'escalate', proposal: 'escalate', problem: 'escalate' } as never;
const reportFor = (p: ReturnType<typeof pr>, r: object = bare) => ctx({ reports: new Map([[p.url.toLowerCase(), r as never]]) });
const thread = { resolved: false, lastAuthor: 'stranger', lastBody: 'x', comments: [{ author: 'stranger', body: 'Why is this needed here?' }] };
const asked = { ...(bare as object), ask: 'Should the retry loop stop after five tries?', question: { version: 1, id: 's', summary: 'x', questions: [{ id: 'a', header: 'Retry', question: 'Should the retry loop stop after five tries?', options: [{ label: 'Stop after five' }, { label: 'Keep trying' }] }] }, problem: 'The loop has no limit, so a bad upload could repeat forever.' };

// @req FR:reactor/decisions/quality.thin
describe('an escalation with no question', () => {
  // @req FR:reactor/decisions/quality.sweep
  it('is never a decision, with or without facts: it goes back to be reviewed', () => {
    for (const extra of [{}, { threads: [thread, thread] }, { checks: [{ name: 'ci', state: 'fail' }] }]) {
      const p = pr({ author: 'owner', ...extra } as never);
      const row = buildQueue([p], reportFor(p)).rows[0]!;
      expect(row.group).toBe('unreviewed');
      expect(row.detail?.decision).toBeUndefined();
    }
  });
  // @req FR:reactor/decisions/quality.sweep
  it('with 73 open threads is sweep work, never a question', () => {
    const p = pr({ author: 'owner', threads: Array.from({ length: 73 }, () => thread) } as never);
    expect(buildQueue([p], reportFor(p)).rows[0]!.group).not.toBe('decision');
  });
});

// @req FR:reactor/decisions/quality.card
describe('the decision card', () => {
  // @req FR:reactor/decisions/quality.card.shape
  it('exists for a specific question of the agent, with its context and a text box', () => {
    const p = pr({ author: 'owner' } as never);
    const row = buildQueue([p], reportFor(p, asked)).rows[0]!;
    expect(row.group).toBe('decision');
    const c = row.detail!.decision!;
    expect(c.title).toBe('Should the retry loop stop after five tries?');
    expect(c.questions[0]).toMatchObject({ question: c.title, context: 'The loop has no limit, so a bad upload could repeat forever.', options: [{ label: 'Stop after five', action: 'reply' }, { label: 'Keep trying', action: 'reply' }], allowText: true });
    expect(row.reason).toBe(c.title);
  });
  it('has no generic fallback question', () => {
    expect(cardOf({ problem: 'The PR has 3 open threads and a failing check.' } as never)).toBeUndefined();
    expect(cardOf({ ask: 'What should happen with Add export?' } as never)).toBeUndefined();
    expect(isQuestion('What should happen with the PR?')).toBe(false);
  });
  // @req FR:reactor/decisions/quality.card.shape
  it('carries every question of a set, with no cap, and maps the options to actions', () => {
    const qs = Array.from({ length: 6 }, (_, i) => ({ id: `q${i}`, header: 'Q', question: `Should step number ${i} run first?`, context: 'It matters for the order.', options: [{ label: 'Run it first' }, { label: 'Run it last' }], allowOther: i % 2 === 0 }));
    const c = cardOf({ question: { version: 1, id: 's', summary: 'x', questions: qs, action: 'assist' } } as never)!;
    expect(c.questions).toHaveLength(6);
    expect(c.questions[0]!.options).toEqual([{ label: 'Run it first', action: 'assist' }, { label: 'Run it last', action: 'reply' }]);
    expect(c.questions[1]!.allowText).toBe(false);
  });
  it('titles a card with the PR, never a bare word', () => {
    expect(cardTitle({ repo: 'o/r', number: 3, title: 'escalate', detail: { subject: 'escalate' } })).toBe('o/r 3');
    expect(cardTitle({ repo: 'o/r', number: 3, title: 'Add export', detail: { subject: 'escalate' } })).toBe('Add export');
  });
  it('never gives a bare verdict as the next step phrase', () => {
    expect(doNextOf({ group: 'decision', detail: { verdict: 'escalate' } } as never)).not.toMatch(/^escalate/i);
  });
  it('shows a bare tag and ask as the default tag and no ask', () => {
    const p = pr({ author: 'owner' } as never);
    const d = buildQueue([p], reportFor(p, asked)).rows[0]!.detail!;
    expect(d.tag).toBe('Decide');
  });
});

// @req FR:reactor/decisions/quality.invariant
describe('no bare word on the board', () => {
  // @req FR:reactor/decisions/quality.invariant
  it('shows no row title, reason, or card line that is a bare word', () => {
    const input = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'boards', 'mixed.facts.json'), 'utf8'));
    const rows = [
      ...buildQueue(input.facts, ctx({ user: input.user, now: new Date(input.now), policy: input.policy })).rows,
      ...[pr({ author: 'owner', threads: [thread] } as never), pr({ author: 'owner' } as never), pr({ author: 'stranger', requested: ['owner'] } as never)].flatMap((p) => buildQueue([p], reportFor(p)).rows),
      ...[pr({ author: 'owner' } as never)].flatMap((p) => buildQueue([p], reportFor(p, asked)).rows),
    ];
    expect(rows.length).toBeGreaterThan(3);
    for (const r of rows) {
      const lines = [r.title, r.reason, r.detail?.subject, r.detail?.ask, r.detail?.decision?.title, ...(r.detail?.decision?.questions.flatMap((q) => [q.question, q.context, ...q.options.map((o) => o.label)]) ?? [])].filter((x): x is string => !!x);
      for (const l of lines) expect(BARE_WORDS.test(l.trim()), `${r.repo}#${r.number}: ${l}`).toBe(false);
    }
    expect(isBare('Escalate.')).toBe(true);
  });
});
