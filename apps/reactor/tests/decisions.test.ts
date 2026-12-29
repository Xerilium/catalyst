import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDecisions } from '../src/host/decisions';

const raise = { key: 'o/r#4', kind: 'ai-question' as const, tag: 'Decide', ask: 'Which side?', problem: 'Which side wins?', proposal: '', set: { version: 1 as const, id: 'q4', summary: 'Which side?', state: 'open' as const, questions: [{ id: 'a', header: 'Side', question: 'Which side wins?', options: [{ label: 'Keep new', recommended: true, description: 'Callers moved.' }, { label: 'Keep old' }] }] } };

// @req NFR:reactor/decisions/test
describe('decisions', () => {
  // @req FR:reactor/decisions/card.where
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

// @req FR:reactor/decisions/many.one
describe('one question of the AI for each PR', () => {
  const set = (id: string) => ({ version: 1 as const, id, summary: 'Which side wins?', state: 'open' as const, questions: [{ id: 'a', header: 'Side', question: 'Which side wins for the whole branch?', options: [{ label: 'Keep new', recommended: true, description: 'Callers moved.' }, { label: 'Keep old' }], multiSelect: false, allowOther: true }] });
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

