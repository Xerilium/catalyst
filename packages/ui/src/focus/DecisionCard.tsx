/**
 * The body of a decision card: each question as a heading, the context under it, its options as answer buttons, and a text box for a reply.
 * The facts of the PR sit in a collapsed Details section after the answers.
 * @req FR:reactor/focus/card.decision
 * @req FR:reactor/focus/card.decision.answers
 * @req FR:reactor/focus/card.decision.details
 */
import type { ReactNode } from 'react';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { Disclosure } from '../disclosure';
import { Markdown } from '../markdown';
import type { Open } from '../links';
import { S, t } from '../strings';
import { FactsStrip } from './FactsStrip';
import { plain } from './plain';
import { QuestionCard, type SendRef } from '../questionCard';

export interface DecisionQuestion { question: string; context: string; options: { label: string; action?: string }[]; allowText: boolean; multi?: boolean }
/** The questions of a decision that the owner can answer in one click: each has two options or more. @req FR:reactor/decisions/card.shape */
export function decisionOf(row: QueueRow): DecisionQuestion[] | undefined {
  const d = row.detail;
  if (!d || row.action !== 'decide') return undefined;
  const ready = (d.decision?.questions ?? []).map((q) => ({ question: (q.question ?? '').trim(), context: (q.context ?? '').trim(), options: (q.options ?? []).filter((o) => o.label?.trim()), allowText: true, multi: (q as { multiSelect?: boolean }).multiSelect === true })).filter((q) => q.question && q.options.length >= 2);
  return ready.length ? ready : undefined;
}

export function DecisionCard({ sendRef, questions, row, now, open, onAnswer, onOpenPr, extra }: { sendRef?: SendRef; questions: DecisionQuestion[]; row: QueueRow; now: number; open: Open; onAnswer: (answer: string) => void; /** An option whose action is `open` goes to the PR and answers nothing. */ onOpenPr: () => void; /** The secondary buttons: Open the PR, Skip, and the menu. */ extra: ReactNode }) {
  const many = questions.length > 1;
  return (
    <>
      {/* One shared card for every question that waits on the owner. @req FR:reactor/chat/ask.card @req FR:reactor/focus/card.decision.complete */}
      <QuestionCard
        {...(sendRef ? { sendRef } : {})}
        questions={questions.map((q) => ({ question: plain(q.question), ...(q.context ? { context: <Markdown text={plain(q.context)} open={open} /> } : {}), options: q.options, multi: q.multi === true, allowText: q.allowText }))}
        sendLabel={(n) => (n > 1 ? t('focusSendAnswers', { n }) : S.focusReplySend)}
        textLabel={(n) => t('focusReplyLabel', { n })}
        actions={extra}
        testIds={{ send: 'focus-primary', question: 'focus-dq', ask: 'focus-ask', context: 'focus-context-text' }}
        onOpen={onOpenPr}
        onSend={(a) => onAnswer(many ? questions.map((q, i) => `${q.question} ${a[i]}`).join('\n') : a[0]!)}
      />
      {/* @req FR:reactor/focus/card.decision.details */}
      {row.detail && (
        <Disclosure label={S.details} className="rx-fo-det">
          <FactsStrip row={row} now={now} />
        </Disclosure>
      )}
    </>
  );
}
