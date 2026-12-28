import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDecisions } from '../src/host/decisions';

const raise = { key: 'o/r#4', kind: 'wrong-catalyst' as const, tag: 'Fix Catalyst', ask: 'Replace it', problem: 'Wrong package.', proposal: 'Use @xerilium/catalyst.' };

// @req NFR:reactor/decisions/test
describe('decisions', () => {
  // @req FR:reactor/sweep-driver/decision
  it('keeps one decision for each PR, saves it to a file, and gives it up as a report only while it waits', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'reactor-dec-')), 'decisions.json');
    const a = createDecisions({ file, now: () => new Date('2026-12-17T10:00:00Z') });
    a.raise(raise);
    a.raise({ ...raise, problem: 'Again.' });
    expect(a.list()).toHaveLength(1);
    expect(a.list()[0]).toMatchObject({ at: '2026-12-17T10:00:00.000Z', problem: 'Again.' });
    expect(createDecisions({ file }).open('O/R#4')).toBeDefined();
    a.answer('o/r#4');
    expect(a.open('o/r#4')).toBeUndefined();
    expect(a.reports().size).toBe(0);
    a.reopen('o/r#4');
    expect([...a.reports().keys()]).toEqual(['https://github.com/o/r/pull/4']);
    a.clear('o/r#4');
    expect(createDecisions({ file }).list()).toEqual([]);
  });
});

// @req FR:reactor/decisions/structured
describe('a question of the AI with no set', () => {
  const prose = 'The AI cannot resolve the rebase of FH 633 without a choice of yours. A) collapse the migrations; B) hand-merge them; I recommend A because it is clean. Which one?';
  const ask = { key: 'o/r#633', kind: 'ai-question' as const, tag: 'Decide', ask: 'Rebase choice', problem: prose, proposal: 'Reply with a comment on the PR.' };
  it('gets a structured set from its text when raised, and from the file when an earlier build saved none', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'reactor-dec-')), 'decisions.json');
    const a = createDecisions({ file });
    a.raise(ask);
    const set = a.open('o/r#633')!.set!;
    expect(set.questions[0]!.options).toHaveLength(2);
    expect(set.questions[0]!.options[0]!.recommended).toBe(true);
    expect(a.raise({ ...ask, key: 'o/r#9', problem: 'No options in this text.' })).toBeUndefined();
    expect(a.open('o/r#9')!.set).toBeUndefined();
    writeFileSync(file, JSON.stringify({ v: 1, decisions: [{ ...ask, at: 'x' }] }));
    expect(createDecisions({ file }).open('o/r#633')!.set!.questions[0]!.options).toHaveLength(2);
  });
});

// @req FR:reactor/decisions/many.one
describe('one question of the AI for each PR', () => {
  const set = (id: string) => ({ version: 1 as const, id, summary: 'Which side wins?', state: 'open' as const, questions: [{ id: 'a', header: 'Side', question: 'Which side wins for the whole branch?', options: [{ label: 'Keep new' }, { label: 'Keep old' }], multiSelect: false, allowOther: true }] });
  const ask = (id: string) => ({ key: 'o/r#5', kind: 'ai-question' as const, tag: 'Decide', ask: 'Which side wins for the whole branch?', problem: 'The AI cannot resolve the rebase without a choice of yours.', proposal: 'Answer in the panel.', set: set(id) });
  it('keeps the draft of the same set and lets a later set replace the older one', () => {
    const d = createDecisions({});
    d.raise(ask('q1'));
    expect(d.draft!('q1', [{ question: 'a', options: ['Keep new'] }])).toBe(true);
    d.raise(ask('q1'));
    expect(d.list()).toHaveLength(1);
    expect(d.list()[0]!.set!.draft).toEqual([{ question: 'a', options: ['Keep new'] }]);
    d.raise(ask('q2'));
    expect(d.list()).toHaveLength(1);
    expect(d.open('o/r#5')!.set!.id).toBe('q2');
    expect(d.open('o/r#5')!.set!.draft).toBeUndefined();
  });
});

// @req FR:reactor/decisions/structured.actions
describe('a decision with its own action', () => {
  const base = { key: 'o/r#5', tag: 'Fix Catalyst', ask: 'Replace the wrong Catalyst package', problem: 'The package is wrong.', proposal: 'An AI session replaces it when you run Assist.' };
  // @req FR:reactor/decisions/structured.actions.assist
  it.each([['wrong-catalyst', 'assist'], ['catalyst-build', 'assist'], ['old-catalyst', 'assist'], ['no-live-test', 'assist'], ['stray-comment', 'assist'], ['no-change', 'assist']] as const)('gets a set with the action as an option: %s', (kind, action) => {
    const d = createDecisions();
    d.raise({ ...base, kind });
    const set = d.open('o/r#5')!.set!;
    expect(set.action).toBe(action);
    expect(set.questions[0]!.options).toHaveLength(2);
    expect(set.questions[0]!.options[0]!.consequence).toBe(base.proposal);
    expect(d.reports().size).toBe(1);
  });
});

// @req FR:reactor/sweep-driver/decision.cta
describe('a decision of Reactor is no question', () => {
  it('reports a button for a fix of Reactor, and a question only for the AI', () => {
    const d = createDecisions({ now: () => new Date('2026-12-17T10:00:00Z') });
    d.raise({ key: 'o/r#1', kind: 'credential', tag: 'Registry access', ask: 'Give Reactor access', problem: 'p', proposal: 'q' });
    d.raise({ key: 'o/r#2', kind: 'old-catalyst', tag: 'Upgrade Catalyst', ask: 'Upgrade', problem: 'p', proposal: 'q' });
    d.raise({ key: 'o/r#3', kind: 'ai-question', tag: 'Q', ask: 'Pick one', problem: 'Pick one. A) x B) y', proposal: '' });
    const r = d.reports();
    expect(r.get('https://github.com/o/r/pull/1')).toMatchObject({ cta: 'Retry' });
    expect(r.get('https://github.com/o/r/pull/1')!.question).toBeUndefined();
    expect(r.get('https://github.com/o/r/pull/2')).toMatchObject({ cta: 'Update Catalyst' });
    expect(r.get('https://github.com/o/r/pull/3')!.cta).toBeUndefined();
  });
});

// @req FR:reactor/sweep-driver/decision.cta.action
describe('the action of a fix button', () => {
  it('gives each fix a route the page calls, and none for a question', async () => {
    const { ctaAction } = await import('../src/host/decisions');
    expect(ctaAction('credential', 'o/r#7')).toMatchObject({ kind: 'retry', label: 'Retry', route: { method: 'POST', path: '/api/driver/status/retry', body: { key: 'o/r#7' } } });
    expect(ctaAction('old-catalyst', 'o/r#7')).toMatchObject({ kind: 'update-catalyst', route: { method: 'POST', path: '/api/catalyst/upgrade', body: { repo: 'o/r' } } });
    expect(ctaAction('run-blocked', 'o/r#7', { blocker: { type: 'needs-local', steps: [] } })).toMatchObject({ kind: 'run-local', route: { method: 'PUT', path: '/api/actions/o/r/7', body: { kind: 'assist' } } });
    expect(ctaAction('catalyst-build', 'o/r#7')).toMatchObject({ kind: 'fix-with-ai' });
    expect(ctaAction('ai-question', 'o/r#7')).toBeUndefined();
  });
});

describe('a row a button alone fixes', () => {
  // @req FR:reactor/decisions/structured.actions.button
  // @req FR:reactor/sweep-driver/decision.retry
  it('has no question and no reply box, and its button retries the status update', () => {
    const d = createDecisions();
    d.raise({ key: 'o/r#2', kind: 'credential', tag: 'Registry access', ask: 'Run gh auth refresh -s read:packages, then select Retry', problem: 'npm.pkg.github.com denied your sign-in access to a package.', proposal: 'p' });
    expect(d.list()[0]!.set).toBeUndefined();
    expect(d.list()[0]!.ask).toBe('Run gh auth refresh -s read:packages, then select Retry');
    expect([...d.reports().values()][0]).toMatchObject({ cta: 'Retry', why: expect.stringContaining('denied'), ctaAction: { route: { method: 'POST', path: '/api/driver/status/retry', body: { key: 'o/r#2' } } } });
  });
  // @req FR:reactor/sweep-driver/decision.credential
  it('drops a row of the older rule when it loads', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'reactor-old-')), 'd.json');
    writeFileSync(file, JSON.stringify({ v: 1, decisions: [{ key: 'o/r#3', kind: 'credential', at: '2026-12-28T00:00:00Z', tag: 'Registry access', ask: 'Give Reactor access to the package registry npm.pkg.github.com?', problem: 'x Reactor signs in with the token of gh only for a PR you wrote, and the registry refused.', proposal: 'p' }] }));
    expect(createDecisions({ file }).list()).toEqual([]);
  });
});
