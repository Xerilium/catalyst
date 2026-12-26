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
import type { Fact } from './facts';
import { plain } from './plain';
import { QuestionCard } from '../questionCard';

export interface DecisionQuestion { question: string; context: string; options: { label: string; action?: string }[]; allowText: boolean; multi?: boolean }
/** The facts the Details section may hold. */
const DETAIL_IDS = ['size', 'checks', 'review', 'activity'];

/**
 * The questions of a decision: the structured ones of the host, else the ask with its cause.
 * A decision with no options takes a typed reply.
 */
export function decisionOf(row: QueueRow): DecisionQuestion[] | undefined {
  const d = row.detail;
  if (!d || row.action !== 'decide') return undefined;
  const fromHost = (d.decision?.questions ?? []).filter((q) => q.question?.trim());
  if (fromHost.length) return fromHost.map((q) => ({ question: q.question.trim(), context: (q.context ?? '').trim(), options: (q.options ?? []).filter((o) => o.label?.trim()), allowText: q.allowText === true || !(q.options ?? []).length, multi: (q as { multiSelect?: boolean }).multiSelect === true }));
  if (d.cta) return undefined;
  const question = (d.ask ?? '').trim();
  if (!question) return undefined;
  return [{ question, context: [d.problem, d.proposal].map((x) => (x ?? '').trim()).filter(Boolean).join('\n\n'), options: [], allowText: true }];
}

export function DecisionCard({ questions, facts, open, onAnswer, onOpenPr, extra }: { questions: DecisionQuestion[]; facts: Fact[]; open: Open; onAnswer: (answer: string) => void; /** An option whose action is `open` goes to the PR and answers nothing. */ onOpenPr: () => void; /** The secondary buttons: Open the PR, Skip, and the menu. */ extra: ReactNode }) {
  const many = questions.length > 1;
  const details = facts.filter((f) => DETAIL_IDS.includes(f.id));
  return (
    <>
      {/* One shared card for every question that waits on the owner. @req FR:reactor/chat/ask.card @req FR:reactor/focus/card.decision.complete */}
      <QuestionCard
        questions={questions.map((q) => ({ question: plain(q.question), ...(q.context ? { context: <Markdown text={plain(q.context)} open={open} /> } : {}), options: q.options, multi: q.multi === true, allowText: q.allowText }))}
        sendLabel={(n) => (n > 1 ? t('focusSendAnswers', { n }) : S.focusReplySend)}
        textLabel={(n) => t('focusReplyLabel', { n })}
        testIds={{ send: 'focus-primary', question: 'focus-dq', ask: 'focus-ask', context: 'focus-context-text' }}
        onOpen={onOpenPr}
        onSend={(a) => onAnswer(many ? questions.map((q, i) => `${q.question} ${a[i]}`).join('\n') : a[0]!)}
      />
      {details.length > 0 && (
        <Disclosure label={S.details} className="rx-fo-det">
          <dl className="rx-fo-facts" data-testid="focus-facts" aria-label={S.focusFacts}>{details.map((f) => <div key={f.id} data-fact={f.id}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl>
        </Disclosure>
      )}
      <div className="rx-fo-acts rx-fo-sec" role="group" aria-label={S.focusMoreActions}>{extra}</div>
    </>
  );
}
