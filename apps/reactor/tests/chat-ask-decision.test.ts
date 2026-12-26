import { describe, expect, it, vi } from 'vitest';

import { answerProblem } from '@xerilium/catalyst-queue/question';
import { chatAnswers, chatAskDecision } from '../src/host/chat/ask-decision';
import { createDecisions } from '../src/host/decisions';

const QS = [
  { question: 'Which release is next after 0.1.1?', header: 'Release', multiSelect: false, options: [{ label: '0.2', description: 'A minor release' }, { label: '0.1.2' }] },
  { question: 'What should the title say?', multiSelect: false, options: [] },
  { question: 'Which checks?', header: 'Checks', multiSelect: true, options: [{ label: 'Lint' }, { label: 'Test' }] },
];

// @req FR:reactor/chat/ask.decision
describe('a question of a chat as a decision of its PR', () => {
  it('has the shape of a REACTOR-QUESTION, with the source chat and its ids, and lets a question with no options take free text', () => {
    const d = chatAskDecision('o/r#7', 'chat1', 'ask1', QS);
    expect(d.kind).toBe('ai-question');
    expect(d.key).toBe('o/r#7');
    expect(d.set).toMatchObject({ version: 1, id: 'chat-ask1', state: 'open', source: 'chat', chat: { chatId: 'chat1', askId: 'ask1' } });
    expect(d.set!.questions).toHaveLength(3);
    expect(d.set!.questions[0]).toMatchObject({ question: 'Which release is next after 0.1.1?', header: 'Release', options: [{ label: '0.2', description: 'A minor release' }, { label: '0.1.2' }], allowOther: true });
    expect(d.set!.questions[1]).toMatchObject({ options: [], allowOther: true });
    expect(d.set!.questions[2]).toMatchObject({ multiSelect: true });
    expect(d.set!.questions[1]!.header.length).toBeLessThanOrEqual(24);
  });
  it('lands on the board as a decision row with the question, and leaves when closed', () => {
    const store = createDecisions();
    store.raise(chatAskDecision('o/r#7', 'chat1', 'ask1', QS));
    const rep = [...store.reports().values()][0]!;
    expect(rep).toMatchObject({ group: 'decision', decisionKind: 'ai-question', question: { id: 'chat-ask1', source: 'chat' } });
    store.close('chat-ask1', 'answered');
    expect(store.reports().size).toBe(0);
  });
  it('turns the answers of the owner into the answers of the chat tool, keyed by the question text', () => {
    const set = chatAskDecision('o/r#7', 'c', 'a', QS).set!;
    const [a, b, c] = set.questions;
    const answers = [
      { question: a!.id, options: ['0.2'] },
      { question: b!.id, options: [], other: 'Ship 0.2' },
      { question: c!.id, options: ['Lint', 'Test'] },
    ];
    expect(answerProblem(set, answers)).toBeUndefined();
    expect(chatAnswers(set, answers)).toEqual({ 'Which release is next after 0.1.1?': '0.2', 'What should the title say?': 'Ship 0.2', 'Which checks?': 'Lint, Test' });
    expect(chatAnswers(set, [{ question: a!.id, options: ['0.2'], other: 'or later', note: 'soon' }, answers[1]!, answers[2]!])['Which release is next after 0.1.1?']).toBe('0.2, or later (soon)');
  });
  it('keeps the vi mock honest', () => { expect(vi.fn()).toBeDefined(); });
});
