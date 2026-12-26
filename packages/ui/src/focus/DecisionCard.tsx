/**
 * The body of a decision card: each question as a heading, the context under it, its options as answer buttons, and a text box for a reply.
 * The facts of the PR sit in a collapsed Details section after the answers.
 * @req FR:reactor/focus/card.decision
 * @req FR:reactor/focus/card.decision.answers
 * @req FR:reactor/focus/card.decision.details
 */
import { useState, type ReactNode } from 'react';
import type { QueueRow } from '@xerilium/catalyst-queue/schema';
import { Button, Textarea } from '../genesis';
import { Disclosure } from '../disclosure';
import { Markdown } from '../markdown';
import type { Open } from '../links';
import { S, t } from '../strings';
import type { Fact } from './facts';
import { plain } from './plain';
import { OptionList } from '../optionList';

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
  const [pick, setPick] = useState<Record<number, string[]>>({});
  const [text, setText] = useState<Record<number, string>>({});
  const many = questions.length > 1;
  const answerOf = (i: number) => (text[i]?.trim() || (pick[i] ?? []).join(', '));
  // @req FR:reactor/focus/card.decision.complete
  const ready = questions.every((_, i) => !!answerOf(i));
  const joined = () => questions.map((q, i) => `${q.question} ${answerOf(i)}`).join('\n');
  const details = facts.filter((f) => DETAIL_IDS.includes(f.id));
  return (
    <>
      {questions.map((q, i) => (
        <div key={i} className="rx-fo-dq" data-testid="focus-dq">
          <h3 className="rx-fo-h3" {...(i === 0 ? { 'data-testid': 'focus-ask' } : {})} title={q.question}>{plain(q.question)}</h3>
          {q.context && <div className="rx-fo-brief" {...(i === 0 ? { 'data-testid': 'focus-context-text' } : {})}><Markdown text={plain(q.context)} open={open} /></div>}
          {q.options.some((o) => o.action !== 'open') && <OptionList label={many ? q.question : S.focusActions} multi={q.multi === true} options={q.options.filter((o) => o.action !== 'open').map((o) => o.label)} value={pick[i] ?? []} onChange={(v) => setPick({ ...pick, [i]: v })} />}
          {q.options.some((o) => o.action === 'open') && <div className="rx-fo-acts">{q.options.filter((o) => o.action === 'open').map((o) => <Button key={o.label} appearance="secondary" size="large" onClick={() => onOpenPr()}>{o.label}</Button>)}</div>}
          {q.allowText && (
            <div className="rx-fo-reply">
              <Textarea aria-label={t('focusReplyLabel', { n: i + 1 })} placeholder={S.focusReplyHint} value={text[i] ?? ''} onChange={(_, d) => setText({ ...text, [i]: d.value })} resize="vertical" />
              
            </div>
          )}
        </div>
      ))}
      {/* @req FR:reactor/focus/path.options.confirm */}
      <div className="rx-fo-acts"><Button appearance="primary" size="large" data-primary data-testid="focus-primary" disabled={!ready} onClick={() => onAnswer(many ? joined() : answerOf(0))}>{many ? t('focusSendAnswers', { n: questions.length }) : S.focusReplySend}</Button></div>
      {details.length > 0 && (
        <Disclosure label={S.details} className="rx-fo-det">
          <dl className="rx-fo-facts" data-testid="focus-facts" aria-label={S.focusFacts}>{details.map((f) => <div key={f.id} data-fact={f.id}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl>
        </Disclosure>
      )}
      <div className="rx-fo-acts rx-fo-sec" role="group" aria-label={S.focusMoreActions}>{extra}</div>
    </>
  );
}
