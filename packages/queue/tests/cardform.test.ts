import { describe, expect, it } from 'vitest';
import { answerBlock, askCard, parseBlock, questionSetOf, type QuestionSet } from '../src/question';

const block = (q: Record<string, unknown>) => `REACTOR-QUESTION: Pick a path\n\`\`\`json reactor-question\n${JSON.stringify({ version: 1, questions: [q] })}\n\`\`\``;
const two = [{ label: 'Keep' }, { label: 'Drop', recommended: true, description: 'Nothing calls it.' }];
const set = (q: Record<string, unknown>) => questionSetOf('o/r#1', block(q))!.set;

describe('the form of a card', () => {
  // @req FR:reactor/decisions/card.shape
  it('puts the recommended option first, keeps its place in the answer block, and takes free text', () => {
    const c = askCard(set({ id: 'a', question: 'Drop the old API?', context: 'No caller is left.', options: two, allowOther: false }))!;
    expect(c.questions[0]!.options.map((o) => o.label)).toEqual(['Drop', 'Keep']);
    expect(c.questions[0]!.allowOther).toBe(true);
    expect(answerBlock(c, [{ question: 'a', options: ['Drop'] }])).toContain('"option":1');
  });
  // @req FR:reactor/decisions/card.shape
  it.each([
    ['one option', { question: 'Q?', options: [two[1]] }],
    ['five options', { question: 'Q?', options: [...two, { label: 'c' }, { label: 'd' }, { label: 'e' }] }],
    ['no recommendation', { question: 'Q?', options: [{ label: 'a' }, { label: 'b' }] }],
    ['no reason', { question: 'Q?', options: [{ label: 'a', recommended: true }, { label: 'b' }] }],
  ])('refuses %s', (_n, q) => { expect(askCard(set({ id: 'a', ...q }))).toBeUndefined(); });
  // @req FR:reactor/decisions/card.shape
  it('refuses free text with no options', () => { expect(askCard(questionSetOf('o/r#1', 'REACTOR-QUESTION: What now?')!.set)).toBeUndefined(); });
  // @req FR:reactor/decisions/card.shape
  it('gives a set with no context the summary as its line', () => {
    expect(askCard(set({ id: 'a', question: 'Drop the old API?', options: two }))!.questions[0]!.context).toBe('Pick a path');
  });
  // @req FR:reactor/decisions/format.input.question
  it('never cuts a question', () => {
    const long = `${'Should the sweep keep every option of this very long question '.repeat(8)}?`.trim();
    expect((parseBlock(block({ id: 'a', question: long, options: two })) as { questions: QuestionSet['questions'] }).questions[0]!.question).toBe(long);
  });
});
