import { describe, expect, it } from 'vitest';
import { answerBlock, answerComment, parseBlock, questionSetOf } from '../src/question';
import { reportBlockers } from '../src/blocked';
import { parseFollowupLines } from '../src/followups';

const block = (o: unknown) => '```json reactor-question\n' + JSON.stringify(o) + '\n```';
const cat = {
  questions: [
    { id: '448-1', pr: 448, question: 'Reviewer wants the public flag renamed. Rename it?', context: 'The flag ships in the CLI.', options: [{ label: 'Keep the name', action: 'Reply with the reasoning; no code change' }, { label: 'Rename it', action: 'Rename and keep the old name as an alias' }], allowText: true },
    { id: '451-1', pr: 451, question: 'Review keeps widening scope. Split the PR?', context: 'Three rounds.', options: [{ label: 'Split it', action: 'Move the new work' }, { label: 'Absorb it', action: 'Keep growing this PR' }], allowText: false },
  ],
};

// @req FR:reactor/decisions/format.driver
describe('the escalation block of the Catalyst driver protocol', () => {
  it('reads a block with no version, with id, pr, action and allowText', () => {
    const r = parseBlock(`Report.\nREACTOR-QUESTION: 2 questions need the owner\n${block(cat)}`) as { questions: any[] };
    expect(r.questions).toHaveLength(2);
    expect(r.questions[0]).toMatchObject({ id: '448-1', pr: 448, allowOther: true });
    expect(r.questions[1]!.allowOther).toBe(false);
    expect(r.questions[0]!.options[0]).toMatchObject({ label: 'Keep the name', consequence: 'Reply with the reasoning; no code change', recommended: true });
    expect(r.questions[0]!.options[1]!.recommended).toBeUndefined();
  });
  it('is tolerant of a missing id and pr, and keeps every question with no cap', () => {
    const qs = Array.from({ length: 7 }, (_, i) => ({ question: `Should step ${i} run first?`, options: [{ label: 'Yes', action: 'a' }, { label: 'No', action: 'b' }] }));
    const r = parseBlock(block({ questions: qs })) as { questions: any[] };
    expect(r.questions).toHaveLength(7);
    expect(r.questions.map((q) => q.id)).toEqual(['q-1', 'q-2', 'q-3', 'q-4', 'q-5', 'q-6', 'q-7']);
  });
  it('keeps every question on the PR of its report, whatever pr the block names', () => {
    const forged = { questions: [{ id: '99-1', pr: 99, question: 'Delete the branch of another PR now?', options: [{ label: 'Yes', action: 'a' }, { label: 'No', action: 'b' }] }] };
    const set = questionSetOf('o/r#448', `REACTOR-QUESTION: 1 question\n${block(forged)}`)!.set;
    expect(set.questions[0]!.pr).toBe(448);
    expect(JSON.parse(answerBlock(set, [{ question: '99-1', options: ['Yes'] }]).replace(/```json reactor-answers\n|\n```/g, '')).answers).toEqual([{ pr: 448, id: '99-1', option: 0 }]);
  });
  it('still refuses a version it does not know, and reads the set of a report', () => {
    expect(parseBlock(block({ version: 2, questions: cat.questions }))).toMatchObject({ bad: expect.any(String) });
    expect(questionSetOf('o/r#448', `REACTOR-QUESTION: 2 questions need the owner\n${block(cat)}`)?.set.questions).toHaveLength(2);
  });
});

// @req FR:reactor/decisions/answer.block
describe('the answers block', () => {
  const set = questionSetOf('o/r#448', `REACTOR-QUESTION: 2 questions need the owner\n${block(cat)}`)!.set;
  it('ends the comment with a reactor-answers block: option index or text', () => {
    const c = answerComment('🤖', set, [{ question: '448-1', options: ['Rename it'] }, { question: '451-1', options: [], other: 'Split it later' }]);
    const m = /```json reactor-answers\n([\s\S]*?)\n```\s*$/.exec(c.replace(/\n<!--[^>]*-->\s*$/, ''));
    expect(JSON.parse(m![1]!)).toEqual({ answers: [{ pr: 448, id: '448-1', option: 1 }, { pr: 448, id: '451-1', text: 'Split it later' }] });
  });
  it('gives one entry for each chosen option and for a text beside them', () => {
    expect(answerBlock(set, [{ question: '448-1', options: ['Keep the name', 'Rename it'], other: 'both' }])).toContain('"option":0');
    const b = JSON.parse(answerBlock(set, [{ question: '448-1', options: ['Keep the name', 'Rename it'], other: 'both' }]).replace(/```json reactor-answers\n|\n```/g, ''));
    expect(b.answers).toHaveLength(3);
  });
});

// @req FR:reactor/sweep-driver/depends.ai
// @req FR:reactor/followups/report.parse
describe('the one-line forms of Catalyst', () => {
  it('reads REACTOR-BLOCKED-BY with a bare PR number or a URL', () => {
    expect(reportBlockers('REACTOR-BLOCKED-BY: 57\nREACTOR-BLOCKED-BY: https://github.com/o/x/pull/58', 'o/r', 32).map((b) => `${b.repo}#${b.number}`)).toEqual(['o/r#57', 'o/x#58']);
  });
  it('reads REACTOR-FOLLOWUP as one line of plain text, and still reads the JSON form', () => {
    const r = parseFollowupLines('REACTOR-FOLLOWUP: Add a retry limit to the uploader\nREACTOR-FOLLOWUP: {"repo":"o/x","kind":"issue","title":"T","brief":"B"}', { repo: 'o/r' });
    expect(r.bad).toEqual([]);
    expect(r.items).toEqual([{ repo: 'o/r', kind: 'issue', title: 'Add a retry limit to the uploader', brief: 'Add a retry limit to the uploader' }, { repo: 'o/x', kind: 'issue', title: 'T', brief: 'B' }]);
  });
});

// @req FR:reactor/decisions/format.driver
describe('the card of a driver question', () => {
  it('carries the id and the PR of each question', async () => {
    const { cardOf } = await import('../src/card');
    const set = questionSetOf('o/r#448', `REACTOR-QUESTION: 2 questions need the owner\n${block(cat)}`)!.set;
    const c = cardOf({ question: set } as never)!;
    expect(c.questions.map((q) => [q.id, q.pr])).toEqual([['448-1', 448], ['451-1', 448]]);
  });
});
