import { describe, expect, it } from 'vitest';
import { proseQuestion, questionFromProse, questionSetOf } from '../src/question';

// A sanitized copy of the text of FH 633.
const FH = 'The AI cannot resolve the rebase of FH 633 without a choice of yours. The two migrations touch the same table, so the branch cannot merge as it is. A) collapse the two migrations into one and drop the older file; B) hand-merge both migrations and keep the history; I recommend A because it leaves one clean migration. Which one?';

describe('prose questions', () => {
  // @req FR:reactor/decisions/legacy.options.parse
  // @req FR:reactor/decisions/legacy.options.rationale
  // @req FR:reactor/decisions/legacy.options.tail
  it('reads the text of FH 633: two options, the recommendation with its reason, and no option or tail in the problem', () => {
    const p = proseQuestion(FH)!;
    expect(p.options.map((o) => o.label.slice(0, 2))).toEqual(['A)', 'B)']);
    expect(p.options[0]!.description).toContain('drop the older file');
    expect(p.options[1]!.description ?? p.options[1]!.label).toContain('keep the history');
    expect(p.options[0]).toMatchObject({ recommended: true });
    expect(p.options[1]!.recommended).toBeUndefined();
    expect(p.rationale).toBe('it leaves one clean migration');
    const body = [p.question, p.context].join(' ');
    expect(body).not.toMatch(/A\)|B\)|I recommend|Which one/);
    expect(body).toContain('without a choice of yours');
    expect(body).not.toMatch(/; *$/);
  });
  // @req FR:reactor/decisions/legacy.options.parse
  it.each([
    ['lines with A)', 'Pick one.\nA) alpha\nB) beta'],
    ['parens (A)', 'Pick one. (A) alpha (B) beta'],
    ['numbered', 'Pick one:\n1. alpha\n2. beta'],
    ['Option A:', 'Pick one.\nOption A: alpha\nOption B: beta'],
    ['semicolons', 'Pick one. A) alpha; B) beta'],
  ])('reads options in the form: %s', (_n, text) => {
    const p = proseQuestion(text)!;
    expect(p.options).toHaveLength(2);
    expect(p.options[0]!.label).toMatch(/alpha$/);
    expect(p.options[1]!.label).toMatch(/beta$/);
    expect([p.question, p.context].join(' ')).not.toMatch(/alpha|beta/);
  });
  it('keeps a real question and finds no option in plain text', () => {
    expect(proseQuestion('Should the cache expire after a day?')).toBeUndefined();
    expect(proseQuestion('Which side wins for the whole branch? A) ours B) theirs')!.question).toBe('Which side wins for the whole branch?');
  });
  // @req FR:reactor/decisions/legacy.options.rationale
  it('reads a recommendation that comes before the options', () => {
    const p = proseQuestion('I recommend B because it is safer. Choose: A) fast B) safe')!;
    expect(p.options[1]).toMatchObject({ recommended: true });
    expect(p.rationale).toBe('it is safer');
    expect([p.question, p.context].join(' ')).not.toMatch(/recommend/);
  });
  // @req FR:reactor/decisions/structured
  it('makes a set from a decision text, and none from text with fewer than two options', () => {
    const s = questionFromProse('o/r#633', FH, 'run1')!;
    expect(s.legacy).toBe(true);
    expect(s.questions[0]!.options).toHaveLength(2);
    expect(s.questions[0]!.options[0]!.consequence).toBeUndefined();
    expect(questionFromProse('o/r#1', 'No options here.')).toBeUndefined();
    expect(questionFromProse('o/r#633', FH, 'run1')!.id).toBe(s.id);
  });
  // @req FR:reactor/decisions/legacy.options.parse
  it('uses the same reader for a report with the REACTOR-QUESTION line', () => {
    const r = questionSetOf('o/r#633', `REACTOR-QUESTION: Rebase choice\n${FH}`, 'r')!;
    const q = r.set.questions[0]!;
    expect(q.options).toHaveLength(2);
    expect(q.context ?? '').not.toMatch(/A\)|B\)/);
  });
});
