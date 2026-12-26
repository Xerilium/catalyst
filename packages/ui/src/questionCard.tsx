/**
 * The one card for questions that wait on the owner, in the chat and in Focus: one question at a time under an "n of m" progress line,
 * the question as the heading with its context under it, aligned option rows (a radio for one answer, a checkbox for many) with their
 * descriptions, "Something else" as a collapsed option that opens a text box, Next or Send, and Skip. A question that is answered
 * folds into a one-line summary that opens it again. Send turns on when every question has an answer; until then the card names what is missing.
 * @req FR:reactor/chat/ask.card
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Button, Checkbox, Input, Radio, RadioGroup, Textarea } from './genesis';
import { S, t } from './strings';

export interface CardQuestion {
  question: string;
  /** A short tag above the question. */
  header?: string;
  /** The text under the question. */
  context?: ReactNode;
  options: { label: string; description?: string; action?: string; recommended?: boolean }[];
  multi?: boolean;
  /** The owner may type an answer of their own. */
  allowText: boolean;
  /** The text is a part of the answer next to the option picked, not instead of it, such as a reply to the AI. */
  textWithOption?: boolean;
  /** The owner may add a note to the answer. */
  allowNote?: boolean;
}

/** The answer to one question: the options picked, the text typed in Something else, and the note. */
export interface CardAnswer { options: string[]; other: string; note: string }

const ELSE = '\u0000else';
const blank = (): CardAnswer => ({ options: [], other: '', note: '' });

export function QuestionCard({ questions, onSend, onSkip, sendLabel, textLabel, testIds, onOpen, initial, onChange, busy, error, skipLabel, actions }: {
  questions: CardQuestion[];
  /** Gets one answer for each question, in order, as text and as its parts. */
  onSend: (answers: string[], parts: CardAnswer[]) => void;
  onSkip?: () => void;
  /** The text of the Send button for the number of questions. */
  sendLabel: (n: number) => string;
  /** The name of the text box of a question that has no options. */
  textLabel: (n: number, question: string) => string;
  testIds?: { send?: string; question?: string; ask?: string; context?: string };
  /** An option with the action `open` calls this, and answers nothing. */
  onOpen?: () => void;
  /** The answers to start with, such as a draft or the recommended options. */
  initial?: Partial<CardAnswer>[];
  /** Runs when an answer changes, so a draft can be saved. */
  onChange?: (parts: CardAnswer[]) => void;
  /** A send is under way. */
  busy?: boolean;
  /** The reason the last send failed. */
  error?: string | undefined;
  skipLabel?: string;
  /** More buttons of the host, in the row of Send and Skip. */
  actions?: ReactNode;
}) {
  const many = questions.length > 1;
  const root = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  // A step moves the focus to the card, so the number keys work on the new question.
  useEffect(() => { if (step > 0) root.current?.focus(); }, [step]);
  const [parts, setParts] = useState<CardAnswer[]>(() => questions.map((q, i) => {
    const a = { ...blank(), ...initial?.[i] };
    return { ...a, options: a.options.filter((o) => q.options.some((x) => x.label === o)).concat(a.other ? [ELSE] : []) };
  }));
  const [noting, setNoting] = useState<boolean[]>(() => questions.map(() => false));
  const set = <T,>(list: T[], i: number, v: T) => list.map((x, n) => (n === i ? v : x));
  const update = (i: number, p: Partial<CardAnswer>) => {
    const next = set(parts, i, { ...parts[i]!, ...p });
    setParts(next);
    onChange?.(next.map((a) => ({ ...a, options: a.options.filter((o) => o !== ELSE) })));
  };
  const answer = (i: number) => {
    const q = questions[i]!;
    const a = parts[i]!;
    const picks = a.options.filter((x) => x !== ELSE);
    const typed = a.options.includes(ELSE) || !q.options.length || q.textWithOption ? a.other.trim() : '';
    if (q.textWithOption) return [...picks, ...(typed ? [typed] : [])].join('; ');
    return q.multi ? [...picks, ...(typed ? [typed] : [])].join(', ') : typed || picks.join(', ');
  };
  const done = questions.map((_, i) => !!answer(i));
  const missing = done.flatMap((d, i) => (d ? [] : [i + 1]));
  const last = step === questions.length - 1;
  const q = questions[step]!;
  const real = q.options.filter((o) => o.action !== 'open');
  const opens = q.options.filter((o) => o.action === 'open');
  const a = parts[step]!;
  const elseOpen = a.options.includes(ELSE);
  const choose = (v: string[]) => update(step, { options: v, ...(v.includes(ELSE) || q.textWithOption ? {} : { other: '' }) });
  const rowLabel = (o: { label: string; description?: string; recommended?: boolean }, n?: number) => (
    <span className="rx-qlabel"><span className="rx-qname">{n !== undefined && n < 6 && <span className="rx-dq-key" aria-hidden>{n + 1}</span>}{o.label}{o.recommended && <span className="rx-qrec"> {S.dqRecommended}</span>}</span>{o.description && <span className="rx-qdesc">{o.description}</span>}</span>
  );
  const name = many ? q.question : S.focusActions;
  const rows = [...real.map((o, n) => ({ value: o.label, node: rowLabel(o, n) })), ...(q.allowText && real.length && !q.textWithOption ? [{ value: ELSE, node: rowLabel({ label: S.chatAskOther }) }] : [])];
  const typedBox = q.allowText && (elseOpen || !real.length || q.textWithOption) && (
    real.length
      ? <Input className="rx-qelse" aria-label={q.textWithOption ? S.dqOther : `${S.chatAskOther}: ${q.question}`} placeholder={q.textWithOption ? S.dqOther : S.chatAskOther} value={a.other} onChange={(_, d) => update(step, { other: d.value })} />
      : <Textarea className="rx-qelse" aria-label={textLabel(step + 1, q.question)} placeholder={S.focusReplyHint} value={a.other} onChange={(_, d) => update(step, { other: d.value })} resize="vertical" />
  );
  const send = () => { if (!busy && missing.length === 0) onSend(questions.map((_, i) => answer(i)), parts.map((x, i) => ({ ...x, options: x.options.filter((o) => o !== ELSE), other: x.options.includes(ELSE) || !questions[i]!.options.length || questions[i]!.textWithOption ? x.other.trim() : '' }))); };
  // A number picks the option with that place in the list. @req FR:reactor/decisions/interview.steps
  const keys = (e: KeyboardEvent) => {
    if (e.altKey || e.metaKey || e.ctrlKey || (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(e.target.tagName) && !/^(radio|checkbox)$/.test((e.target as HTMLInputElement).type))) return;
    const o = /^[1-6]$/.test(e.key) ? real[Number(e.key) - 1] : undefined;
    if (!o) return;
    e.preventDefault();
    choose(q.multi ? (a.options.includes(o.label) ? a.options.filter((x) => x !== o.label) : [...a.options, o.label]) : [o.label]);
  };
  return (
    <div ref={root} tabIndex={-1} className="rx-qc" data-testid={testIds?.question ?? 'question-card'} onKeyDown={keys}>
      {many && (
        <ol className="rx-qsums" aria-label={S.qDone}>
          {questions.slice(0, step).map((s, i) => (
            <li key={i}><button type="button" className="rx-qsum" onClick={() => setStep(i)}><span className="rx-qsumq">{s.question}</span><span className="rx-qsuma">{answer(i) || S.qUnanswered}</span></button></li>
          ))}
        </ol>
      )}
      {many && <p className="rx-qprogress" aria-live="polite">{t('qProgress', { n: step + 1, m: questions.length })}</p>}
      {q.header && <span className="rx-askchip">{q.header}</span>}
      <h3 className={testIds?.ask ? 'rx-qh rx-fo-h3' : 'rx-qh'} title={q.question} {...(step === 0 && testIds?.ask ? { 'data-testid': testIds.ask } : {})}>{q.question}</h3>
      {q.context && <div className="rx-qctx" {...(step === 0 && testIds?.context ? { 'data-testid': testIds.context } : {})}>{q.context}</div>}
      {rows.length > 0 && (q.multi
        ? <div role="group" aria-label={name} className="rx-qopts">{rows.map((r) => <Checkbox key={r.value} label={r.node} checked={a.options.includes(r.value)} onChange={(_, d) => choose(d.checked ? [...a.options, r.value] : a.options.filter((x) => x !== r.value))} />)}</div>
        : <RadioGroup aria-label={name} className="rx-qopts" value={a.options[0] ?? ''} onChange={(_, d) => choose([d.value])}>{rows.map((r) => <Radio key={r.value} value={r.value} label={r.node} />)}</RadioGroup>)}
      {typedBox}
      {q.allowNote && (noting[step] || a.note
        ? <Textarea className="rx-qelse" aria-label={S.dqNote} placeholder={S.dqNote} value={a.note} onChange={(_, d) => update(step, { note: d.value })} resize="vertical" />
        : <Button size="small" appearance="transparent" className="rx-qnote" onClick={() => setNoting((n) => set(n, step, true))}>{S.dqAddNote}</Button>)}
      {opens.length > 0 && <div className="rx-qopen">{opens.map((o) => <Button key={o.label} appearance="secondary" onClick={() => onOpen?.()}>{o.label}</Button>)}</div>}
      <div className="rx-qact">
        {last || missing.length === 0
          ? <Button appearance="primary" data-primary {...(testIds?.send ? { 'data-testid': testIds.send } : {})} disabled={missing.length > 0 || !!busy} onClick={send}>{busy ? S.dqSending : sendLabel(questions.length)}</Button>
          : <Button appearance="primary" data-primary disabled={!done[step]} onClick={() => setStep(step + 1)}>{S.qNext}</Button>}
        {onSkip && <Button appearance="subtle" onClick={onSkip}>{skipLabel ?? S.chatAskSkip}</Button>}
        {actions}
      </div>
      {last && missing.length > 0 && many && <p className="rx-qmissing" role="status">{t('qMissing', { list: missing.join(', ') })}</p>}
      {error && <p className="rx-qerr" role="status" aria-live="polite">{error}</p>}
    </div>
  );
}
