import { describe, expect, it } from 'vitest';
import { answerComment, answerMarker, answerProblem, legacyOptions, parseBlock, questionSetOf, setId } from '../src/question';

const block = (o: unknown) => `Done.\nREACTOR-QUESTION: Which side wins?\n\`\`\`json reactor-question\n${JSON.stringify(o)}\n\`\`\``;
const good = { version: 1, questions: [{ id: 'a', header: 'Side', question: 'Which side wins for the whole branch?', context: '**Long** context\n\n- one\n- two', options: [{ label: 'Collapse', description: 'One file', recommended: true, consequence: 'Drops the older file.' }, { label: 'Keep both', recommended: true }, { label: 'Hand' }], links: [{ label: 'Doc', url: 'https://x.dev/a' }, { label: 'Bad', url: 'http://x.dev' }] }] };

// @req FR:reactor/decisions/format.parse
describe('question block', () => {
  // @req FR:reactor/decisions/format.parse.recommend
  // @req FR:reactor/decisions/format.input.links
  // @req FR:reactor/decisions/format.input
  // @req FR:reactor/decisions/$question
  // @req FR:reactor/decisions/$option
  // @req FR:reactor/decisions/$question-set
  it('reads a block, keeps https links, marks one recommended option, and defaults allowOther', () => {
    const r = questionSetOf('o/r#1', block(good), 'run1')!;
    expect(r.bad).toBeUndefined();
    const q = r.set.questions[0]!;
    expect(r.set.legacy).toBeUndefined();
    expect(q.options.filter((o) => o.recommended)).toHaveLength(1);
    expect(q.links).toEqual([{ label: 'Doc', url: 'https://x.dev/a' }]);
    expect(q.allowOther).toBe(true);
    expect(q.context).toContain('- two');
  });
  // @req FR:reactor/decisions/format.parse.bad
  it('falls back to the legacy view with a reason for a bad block', () => {
    const r = questionSetOf('o/r#1', block({ version: 2, questions: [] }), 'r')!;
    expect(r.set.legacy).toBe(true);
    expect(r.bad).toMatch(/version/);
    expect(parseBlock('```json reactor-question\n{nope\n```')).toEqual({ bad: 'The block is not valid JSON.' });
  });
  // @req FR:reactor/decisions/format.parse.cut
  it('cuts a long text at a word with no ellipsis, and keeps every question', () => {
    const q = { ...good.questions[0]!, id: 'x', question: 'word '.repeat(100) };
    const r = parseBlock(block({ version: 1, questions: [1, 2, 3, 4, 5].map((i) => ({ ...q, id: `q${i}` })) }));
    expect('questions' in r!).toBe(true);
    if ('questions' in r!) { expect(r.questions).toHaveLength(5); expect(r.questions[0]!.question.length).toBeLessThanOrEqual(300); expect(r.questions[0]!.question).not.toMatch(/…/); }
  });
  // @req FR:reactor/decisions/format.input.flags
  // @req FR:reactor/decisions/format.input.question
  // @req FR:reactor/decisions/format.input.options
  it('holds a question to its limits: a unique id, two to six options, a short header, and single choice unless multiSelect is set', () => {
    const opt = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `Option ${i + 1}` }));
    const q = (o: object) => parseBlock(block({ version: 1, questions: [{ id: 'a', header: 'H', question: 'Which?', options: opt(3), ...o }] }));
    const one = q({ header: 'h'.repeat(40), options: opt(8) });
    expect('questions' in one!).toBe(true);
    if ('questions' in one!) {
      expect(one.questions[0]!.header.length).toBeLessThanOrEqual(24);
      expect(one.questions[0]!.options).toHaveLength(6);
      expect(one.questions[0]!.multiSelect).toBe(false);
      expect(one.questions[0]!.allowOther).toBe(true);
    }
    expect(q({ options: opt(1) })).toEqual({ bad: 'A question lacks an id, a text, or two options.' });
    const dup = parseBlock(block({ version: 1, questions: [{ id: 'a', question: 'One?', options: opt(2) }, { id: 'a', question: 'Two?', options: opt(2) }] }));
    expect(dup).toEqual({ bad: 'A question lacks an id, a text, or two options.' });
    const multi = q({ multiSelect: true, allowOther: false, options: [{ label: 'A', recommended: true }, { label: 'B', recommended: true }] });
    if ('questions' in multi!) { expect(multi.questions[0]!.multiSelect).toBe(true); expect(multi.questions[0]!.allowOther).toBe(false); expect(multi.questions[0]!.options.filter((o) => o.recommended)).toHaveLength(2); }
    else throw new Error('multi');
  });
  // @req FR:reactor/decisions/format.id
  it('gives a stable id for the same PR, run, and summary', () => {
    expect(setId('O/R#1', 'a', 'Which side?')).toBe(setId('o/r#1', 'a', 'which  side'));
    expect(setId('o/r#1', 'a', 'x')).not.toBe(setId('o/r#1', 'b', 'x'));
  });
});

// @req FR:reactor/decisions/legacy.options
describe('legacy question', () => {
  const text = 'REACTOR-QUESTION: Which side wins for the whole branch? A) collapse the two migrations into one B) keep both and rename the newer C) stop. I recommend B because it is safe.';
  // @req FR:reactor/decisions/legacy.options.recommend
  it('shows the whole text and detects lettered options and the recommendation', () => {
    const r = questionSetOf('o/r#1', text)!;
    expect(r.set.legacy).toBe(true);
    const o = r.set.questions[0]!.options;
    expect(o.map((x) => x.label)).toEqual(['collapse the two migrations into one', 'keep both and rename the newer', 'stop']);
    expect(o.find((x) => x.recommended)?.label).toBe('keep both and rename the newer');
    
    expect(r.set.questions[0]!.context ?? '').not.toContain('keep both');
  });
  it('detects numbered and Option C: choices, and none when fewer than two', () => {
    expect(legacyOptions('Pick:\n1. alpha\n2. beta')).toHaveLength(2);
    expect(legacyOptions('Option A: x\nOption B: y')).toHaveLength(2);
    expect(legacyOptions('Just a question?')).toEqual([]);
  });
});

// @req FR:reactor/decisions/submit.comment
describe('answer', () => {
  const set = questionSetOf('o/r#1', block(good), 'r')!.set;
  // @req FR:reactor/decisions/submit.validate
  // @req FR:reactor/decisions/$answer
  it('rejects an unanswered question, an unknown option, and a long text', () => {
    expect(answerProblem(set, [])).toMatch(/no answer/);
    expect(answerProblem(set, [{ question: 'a', options: ['Nope'] }])).toMatch(/does not exist/);
    expect(answerProblem(set, [{ question: 'a', options: [], other: 'x'.repeat(4001) }])).toMatch(/too long/);
    expect(answerProblem(set, [{ question: 'a', options: [], other: 'my way' }])).toBeUndefined();
    expect(answerProblem(set, [{ question: 'a', options: ['Collapse', 'Hand'] }])).toMatch(/one option/);
  });
  // @req FR:reactor/decisions/submit.comment.text
  it('writes a plain comment with the prefix, the labels, the note, and the marker', () => {
    const c = answerComment('⚛️ [Catalyst][Reactor]', set, [{ question: 'a', options: ['Collapse'], other: 'but keep the index', note: 'thanks' }], true);
    expect(c.startsWith('⚛️ [Catalyst][Reactor]')).toBe(true);
    expect(c).toContain('- Collapse');
    expect(c).toContain('- but keep the index');
    expect(c).toContain('Note: thanks');
    expect(c).toContain('The PR changed after the AI asked.');
    expect(c.trimEnd().endsWith(answerMarker(set.id))).toBe(true);
  });
});
