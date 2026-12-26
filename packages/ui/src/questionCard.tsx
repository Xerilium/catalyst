/**
 * The one card for questions that wait on the owner, in the chat and in Focus: one question at a time under an "n of m" progress line,
 * the question as the heading with its context under it, aligned option rows (a radio for one answer, a checkbox for many) with their
 * descriptions, "Something else" as a collapsed option that opens a text box, Next or Send, and Skip. A question that is answered
 * folds into a one-line summary that opens it again. Send turns on when every question has an answer; until then the card names what is missing.
 * @req FR:reactor/chat/ask.card
 */
import { useState, type ReactNode } from 'react';
import { Button, Checkbox, Input, Radio, RadioGroup, Textarea } from './genesis';
import { S, t } from './strings';

export interface CardQuestion {
  question: string;
  /** A short tag above the question. */
  header?: string;
  /** The text under the question. */
  context?: ReactNode;
  options: { label: string; description?: string; action?: string }[];
  multi?: boolean;
  /** The owner may type an answer of their own. */
  allowText: boolean;
}

const ELSE = '\u0000else';

export function QuestionCard({ questions, onSend, onSkip, sendLabel, textLabel, testIds, onOpen }: {
  questions: CardQuestion[];
  /** Gets one answer for each question, in order. */
  onSend: (answers: string[]) => void;
  onSkip?: () => void;
  /** The text of the Send button for the number of questions. */
  sendLabel: (n: number) => string;
  /** The name of the text box of a question that has no options. */
  textLabel: (n: number, question: string) => string;
  testIds?: { send?: string; question?: string; ask?: string; context?: string };
  /** An option with the action `open` calls this, and answers nothing. */
  onOpen?: () => void;
}) {
  const many = questions.length > 1;
  const [step, setStep] = useState(0);
  const [pick, setPick] = useState<string[][]>(() => questions.map(() => []));
  const [text, setText] = useState<string[]>(() => questions.map(() => ''));
  const set = <T,>(list: T[], i: number, v: T) => list.map((x, n) => (n === i ? v : x));
  const answer = (i: number) => {
    const q = questions[i]!;
    const picks = pick[i]!.filter((x) => x !== ELSE);
    const typed = pick[i]!.includes(ELSE) || !q.options.length ? text[i]!.trim() : '';
    return q.multi ? [...picks, ...(typed ? [typed] : [])].join(', ') : typed || picks.join(', ');
  };
  const done = questions.map((_, i) => !!answer(i));
  const missing = done.flatMap((d, i) => (d ? [] : [i + 1]));
  const last = step === questions.length - 1;
  const q = questions[step]!;
  const real = q.options.filter((o) => o.action !== 'open');
  const opens = q.options.filter((o) => o.action === 'open');
  const elseOpen = pick[step]!.includes(ELSE);
  const choose = (v: string[]) => setPick((p) => set(p, step, v));
  const rowLabel = (o: { label: string; description?: string }) => (
    <span className="rx-qlabel"><span className="rx-qname">{o.label}</span>{o.description && <span className="rx-qdesc">{o.description}</span>}</span>
  );
  const name = many ? q.question : S.focusActions;
  const rows = [...real.map((o) => ({ value: o.label, node: rowLabel(o) })), ...(q.allowText && real.length ? [{ value: ELSE, node: rowLabel({ label: S.chatAskOther }) }] : [])];
  const box = (
    q.allowText && (elseOpen || !real.length) && (
      real.length
        ? <Input className="rx-qelse" aria-label={`${S.chatAskOther}: ${q.question}`} placeholder={S.chatAskOther} value={text[step]!} onChange={(_, d) => setText((x) => set(x, step, d.value))} />
        : <Textarea className="rx-qelse" aria-label={textLabel(step + 1, q.question)} placeholder={S.focusReplyHint} value={text[step]!} onChange={(_, d) => setText((x) => set(x, step, d.value))} resize="vertical" />
    )
  );
  return (
    <div className="rx-qc" data-testid={testIds?.question ?? 'question-card'}>
      {many && (
        <ol className="rx-qsums" aria-label={S.qDone}>
          {questions.slice(0, step).map((s, i) => (
            <li key={i}><button type="button" className="rx-qsum" onClick={() => setStep(i)}><span className="rx-qsumq">{s.question}</span><span className="rx-qsuma">{answer(i) || S.qUnanswered}</span></button></li>
          ))}
        </ol>
      )}
      {many && <p className="rx-qprogress" aria-live="polite">{t('qProgress', { n: step + 1, m: questions.length })}</p>}
      {q.header && <span className="rx-askchip">{q.header}</span>}
      <h3 className="rx-qh" {...(step === 0 && testIds?.ask ? { 'data-testid': testIds.ask } : {})}>{q.question}</h3>
      {q.context && <div className="rx-qctx" {...(step === 0 && testIds?.context ? { 'data-testid': testIds.context } : {})}>{q.context}</div>}
      {rows.length > 0 && (q.multi
        ? <div role="group" aria-label={name} className="rx-qopts">{rows.map((r) => <Checkbox key={r.value} label={r.node} checked={pick[step]!.includes(r.value)} onChange={(_, d) => choose(d.checked ? [...pick[step]!, r.value] : pick[step]!.filter((x) => x !== r.value))} />)}</div>
        : <RadioGroup aria-label={name} className="rx-qopts" value={pick[step]![0] ?? ''} onChange={(_, d) => choose([d.value])}>{rows.map((r) => <Radio key={r.value} value={r.value} label={r.node} />)}</RadioGroup>)}
      {box}
      {opens.length > 0 && <div className="rx-qopen">{opens.map((o) => <Button key={o.label} appearance="secondary" onClick={() => onOpen?.()}>{o.label}</Button>)}</div>}
      <div className="rx-qact">
        {last || missing.length === 0
          ? <Button appearance="primary" data-primary {...(testIds?.send ? { 'data-testid': testIds.send } : {})} disabled={missing.length > 0} onClick={() => onSend(questions.map((_, i) => answer(i)))}>{sendLabel(questions.length)}</Button>
          : <Button appearance="primary" data-primary disabled={!done[step]} onClick={() => setStep(step + 1)}>{S.qNext}</Button>}
        {onSkip && <Button appearance="subtle" onClick={onSkip}>{S.chatAskSkip}</Button>}
      </div>
      {last && missing.length > 0 && many && <p className="rx-qmissing" role="status">{t('qMissing', { list: missing.join(', ') })}</p>}
    </div>
  );
}
