import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDecisions, ownSet } from '../src/host/decisions';
import { setId, type QuestionSet } from '@xerilium/catalyst-queue/question';

const set = (id: string): QuestionSet => ({ version: 1, id, summary: 'Drop the old API?', state: 'open', questions: [{ id: 'a', header: 'API', question: 'Drop the old API?', context: 'No caller is left.', options: [{ label: 'Keep' }, { label: 'Drop', recommended: true, description: 'Nothing calls it.' }] }] });
const ask = { key: 'o/r#4', kind: 'ai-question' as const, tag: 'Decide', ask: 'Drop the old API?', problem: 'No caller is left.', proposal: '' };
const fileOf = (decisions: object[]) => { const file = join(mkdtempSync(join(tmpdir(), 'reactor-card-')), 'decisions.json'); writeFileSync(file, JSON.stringify({ v: 1, decisions })); return file; };

// @req NFR:reactor/decisions/test
describe('a decision shows only as a card', () => {
  // @req FR:reactor/decisions/card.shape
  it('shows a set of the card shape, recommended first', () => {
    const d = createDecisions();
    d.raise({ ...ask, set: set('q1') });
    expect([...d.reports().values()][0]!.question!.questions[0]!.options[0]!.label).toBe('Drop');
    expect(d.pendingWork()).toEqual([]);
  });
  // @req FR:reactor/decisions/card.restate
  it('holds back a question of another shape and lists it for one restate run', () => {
    const d = createDecisions();
    d.raise({ ...ask, problem: 'Pick a path. Reply with a comment.' });
    expect(d.list()).toEqual([]);
    expect(d.open('o/r#4')).toBeUndefined();
    expect(d.reports().size).toBe(0);
    expect(d.pendingWork()).toMatchObject([{ key: 'o/r#4', restate: { text: expect.stringContaining('Pick a path') } }]);
    d.done('o/r#4');
    expect(d.pendingWork()).toEqual([]);
  });
  // @req FR:reactor/decisions/card.restate
  it('converts an old question and blocked run at load, and keeps that across a restart', () => {
    const file = fileOf([
      { ...ask, at: '2026-12-01T00:00:00Z' },
      { key: 'o/r#5', kind: 'run-blocked', tag: 'Run blocked', ask: 'Finish your steps for R 5', problem: 'R 5 waits for you. 1. Pick A, B, or C.', proposal: 'Do the steps, then select Retry.', blocker: { type: 'needs-owner', steps: ['Pick A, B, or C'] }, at: '2026-12-01T00:00:00Z' },
    ]);
    const d = createDecisions({ file });
    expect(d.reports().size).toBe(0);
    expect(d.pendingWork().map((x) => x.key)).toEqual(['o/r#4', 'o/r#5']);
    d.raise({ ...ask, set: set('q2') });
    const b = createDecisions({ file });
    expect(b.pendingWork().map((x) => x.key)).toEqual(['o/r#5']);
    expect(b.open('o/r#4')).toBeDefined();
  });
  // @req FR:reactor/decisions/card.retired @req FR:reactor/decisions/card.only
  it('drops the cards of work that is no decision, and queues the stale pin as AI work', () => {
    const row = (n: number, kind: string, task?: string) => ({ key: `o/r#${n}`, kind, tag: 't', ask: 'a', problem: 'p', proposal: 'q', at: 'x', ...(task ? { task } : {}) });
    const d = createDecisions({ file: fileOf([row(1, 'old-catalyst'), row(2, 'wrong-catalyst'), row(3, 'no-live-test'), row(4, 'catalyst-build'), row(5, 'stale-pin', 'Merge the default branch.')]) });
    expect(d.reports().size).toBe(0);
    expect(d.list()).toEqual([]);
    expect(d.pendingWork()).toMatchObject([{ key: 'o/r#5', task: 'Merge the default branch.' }]);
    d.done('o/r#5');
    d.raise(row(5, 'stale-pin', 'Merge the default branch.') as never);
    expect(d.pendingWork()).toEqual([]);
  });
  // @req FR:reactor/decisions/card.fresh
  it('takes a card off and restates it after activity on the PR', () => {
    const d = createDecisions();
    d.raise({ ...ask, set: set('q1') });
    d.restate('o/r#4');
    expect(d.reports().size).toBe(0);
    expect(d.pendingWork()).toMatchObject([{ key: 'o/r#4', restate: { text: expect.stringContaining('Drop the old API?') } }]);
  });
  // @req FR:reactor/decisions/card.shape
  it('builds the card of its own approval with two options and a reason', () => {
    const d = createDecisions();
    d.raise({ key: 'o/r#6', kind: 'credential', tag: 'Registry access', ask: 'a', problem: 'p', proposal: 'q', set: ownSet('o/r#6', 'Did you sign in?', 'The registry denied you.', ['Retry now', 'Reactor cannot sign in for you.'], 'Leave this PR') });
    expect(d.open('o/r#6')!.set!.questions[0]!.options.map((o) => o.label)).toEqual(['Retry now', 'Leave this PR']);
    expect(setId('o/r#6', undefined, 'x')).toBeTruthy();
  });
});
