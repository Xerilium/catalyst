/**
 * A question that an agent asks in a chat, as a decision of its PR: the same set as a REACTOR-QUESTION, with the source chat.
 * @req FR:reactor/chat/ask.decision
 */
import { cutWord, LIMITS, type Answer, type QuestionSet } from '@xerilium/catalyst-queue/question';
import type { Decision } from '../decisions';
import type { AskQuestion } from './types';

/** The decision that holds the open question of a chat. A question with no options takes free text. */
export function chatAskDecision(key: string, chatId: string, askId: string, questions: AskQuestion[]): Omit<Decision, 'at' | 'answered'> {
  const first = questions[0]?.question ?? 'The AI asks a question.';
  const set: QuestionSet = {
    version: 1, id: `chat-${askId}`, summary: cutWord(first, LIMITS.question), state: 'open', source: 'chat', chat: { chatId, askId, texts: questions.map((q) => q.question) }, action: 'chat', asked: new Date().toISOString(),
    questions: questions.map((q, i) => ({
      id: `q${i}`, header: cutWord(q.header || q.question, LIMITS.header), question: cutWord(q.question, LIMITS.question), ...(q.context ? { context: cutWord(q.context, LIMITS.context) } : {}), allowOther: true, ...(q.multiSelect ? { multiSelect: true } : {}),
      options: q.options.slice(0, LIMITS.optionsMax).map((o) => ({ label: cutWord(o.label, LIMITS.label), ...(o.description ? { description: o.description } : {}) })),
    })),
  };
  return {
    key, kind: 'ai-question', ask: cutWord(first, LIMITS.question), tag: 'Answer', set,
    problem: `The AI in the chat asks: ${questions.map((q) => q.question).join(' ')}`,
    proposal: 'Answer the question here or in the chat. The AI continues with your answer.',
    actions: ['Reply', 'Open the PR'],
  };
}

/** The answers of the owner as the AskUserQuestion tool takes them: the text of each question and its answer. */
export function chatAnswers(set: QuestionSet, answers: Answer[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [i, q] of set.questions.entries()) {
    const a = answers.find((x) => x.question === q.id);
    const parts = [...(a?.options ?? []), a?.other?.trim()].filter(Boolean).join(', ');
    out[set.chat?.texts?.[i] ?? q.question] = a?.note?.trim() ? `${parts} (${a.note.trim()})` : parts;
  }
  return out;
}
