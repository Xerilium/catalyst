/**
 * The one card for questions that wait on the owner, in the chat, in Focus, and on the board row: one question at a time under an "n of m" progress
 * line, the question as the heading with its context under it, aligned option rows (a radio for one answer, a checkbox for many) with their
 * descriptions, "Something else" as a collapsed option that opens a text box, an optional note, Back, Next or Send, and Skip. An answered question
 * folds into a one-line summary that opens it again. Send turns on when every question has an answer; until then the card names what is missing.
 * Keys: a number picks an option, Enter goes on or sends, Backspace or `[` goes back, `]` goes on, Up and Down move between checkboxes,
 * `o` opens the text box, `n` opens the note, Ctrl or Cmd+Enter sends, and Esc leaves.
 * @req FR:reactor/chat/ask.card
 * @req FR:reactor/decisions/use.keys.safe
 */
import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Button, Checkbox, Checkmark16Regular, Input, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Radio, RadioGroup, SplitButton, Textarea } from './genesis';
import { S, t } from './strings';

export interface CardQuestion {
  question: string;
  /** A short tag above the question. */
  header?: string;
  /** The text under the question. */
  context?: ReactNode;
  options: { label: string; description?: string; action?: string; recommended?: boolean }[];
  /** The reader was not sure of the question, so no option is taken for the owner. */
  unsure?: boolean;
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

const blank = (): CardAnswer => ({ options: [], other: '', note: '' });
const TEXT = (e: KeyboardEvent) => e.target instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(e.target.tagName) && !/^(radio|checkbox)$/.test((e.target as HTMLInputElement).type);

const LASTING = 'Allow in this chat';

/**
 * An approval of Reactor: its text and a row of buttons. The wider yes sits in the menu of the first one, and typing a message says no.
 * @req FR:reactor/chat/ask.card.buttons
 */
export function Approval({ q, pick }: { q: { question: string; options: { label: string }[]; context?: ReactNode }; pick: (label: string) => void }) {
  const lasting = q.options.some((o) => o.label === LASTING);
  const [yes, ...rest] = q.options.filter((o) => o.label !== LASTING);
  return (
    <div className="rx-qc" data-testid="question-card">
      <h3 className="rx-qh">{q.question}</h3>
      {q.context && <div className="rx-qctx" data-testid="chat-ask-context">{q.context}</div>}
      <div className="rx-qact">
        {yes && (lasting ? (
          <Menu positioning="below-end">
            <MenuTrigger disableButtonEnhancement>
              {(trigger) => <SplitButton appearance="primary" menuButton={{ ...trigger, 'aria-label': S.chatAllowMore }} primaryActionButton={{ onClick: () => pick(yes.label) }}>{yes.label}</SplitButton>}
            </MenuTrigger>
            <MenuPopover><MenuList><MenuItem icon={<Checkmark16Regular />} onClick={() => pick(LASTING)}>{LASTING}</MenuItem></MenuList></MenuPopover>
          </Menu>
        ) : <Button appearance="primary" onClick={() => pick(yes.label)}>{yes.label}</Button>)}
        {rest.map((o) => <Button key={o.label} appearance="secondary" onClick={() => pick(o.label)}>{o.label}</Button>)}
      </div>
      {lasting && <p className="rx-qhint">{S.chatAskInstead}</p>}
    </div>
  );
}

/** Sends the card from outside it, as the `Cmd+Enter` of Focus does. */
export type SendRef = { current: (() => void) | undefined };

export function QuestionCard({ questions, sendRef, onSend, onSkip, sendLabel, textLabel, testIds, onOpen, value, initial, onChange, busy, error, quick, skipLabel, actions, notice, otherLabel = S.chatAskOther, onEscape }: {
  questions: CardQuestion[];
  /** When set, a key send takes the recommended option for a question with no answer. */
  sendRef?: SendRef;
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
  /** The answers when the host keeps them, so two cards of one set agree. */
  value?: CardAnswer[];
  /** The answers to start with, when the card keeps them. */
  initial?: Partial<CardAnswer>[];
  /** Runs when an answer changes, so a draft can be saved. */
  onChange?: (parts: CardAnswer[]) => void;
  /** One question with one answer goes out on the click of its option, with no Send. @req FR:reactor/chat/ask.card.quick */
  quick?: boolean;
  /** A send is under way. */
  busy?: boolean;
  /** The reason the last send failed. */
  error?: string | undefined;
  skipLabel?: string;
  /** More buttons of the host, in the row of Send and Skip. */
  actions?: ReactNode;
  /** A line above the question, such as a warning. */
  notice?: ReactNode;
  /** The name of the "something else" option and its text box. */
  otherLabel?: string;
  /** Esc in the card. */
  onEscape?: () => void;
}) {
  const many = questions.length > 1;
  const root = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  const [own, setOwn] = useState<CardAnswer[]>(() => questions.map((_, i) => ({ ...blank(), ...initial?.[i] })));
  const parts = value ?? own;
  // The text box of "something else" is open while it holds text, or when the owner opened it.
  const [elseOn, setElseOn] = useState<boolean[]>(() => questions.map((_, i) => !!parts[i]?.other.trim()));
  const [noting, setNoting] = useState<boolean[]>(() => questions.map(() => false));
  // A step moves the focus to the card, so the keys work on the new question.
  const moved = useRef(false);
  useEffect(() => { if (moved.current) root.current?.focus(); moved.current = true; }, [step]);
  const set = <T,>(list: T[], i: number, v: T) => list.map((x, n) => (n === i ? v : x));
  const update = (i: number, p: Partial<CardAnswer>) => {
    const next = set(parts, i, { ...parts[i]!, ...p });
    if (!value) setOwn(next);
    onChange?.(next);
  };
  const typedOf = (i: number) => (elseOn[i] || !questions[i]!.options.length || questions[i]!.textWithOption ? parts[i]!.other.trim() : '');
  const answer = (i: number) => {
    const q = questions[i]!;
    const picks = parts[i]!.options;
    const typed = typedOf(i);
    if (q.textWithOption) return [...picks, ...(typed ? [typed] : [])].join('; ');
    return q.multi ? [...picks, ...(typed ? [typed] : [])].join(', ') : typed || picks.join(', ');
  };
  const done = questions.map((_, i) => !!answer(i));
  const missing = done.flatMap((d, i) => (d ? [] : [i + 1]));
  const last = step === questions.length - 1;
  const q = questions[step]!;
  const a = parts[step]!;
  const ELSE = '\u0000else';
  const real = q.options.filter((o) => o.action !== 'open');
  const opens = q.options.filter((o) => o.action === 'open');
  const elseHere = !!elseOn[step] && !q.textWithOption;
  const choose = (v: string[]) => {
    if (!q.multi && !q.textWithOption) setElseOn((e) => set(e, step, false));
    update(step, { options: v, ...(!q.multi && !q.textWithOption ? { other: '' } : {}) });
  };
  const pickElse = (on: boolean) => {
    setElseOn((e) => set(e, step, on));
    update(step, q.multi ? (on ? {} : { other: '' }) : { options: [], other: on ? a.other : '' });
  };
  const rowLabel = (o: { label: string; description?: string; recommended?: boolean }) => (
    <span className="rx-qlabel"><span className="rx-qname">{o.label}{o.recommended && <span className="rx-qrec"> {S.dqRecommended}</span>}</span>{o.description && <span className="rx-qdesc">{o.recommended ? o.description.replace(/^\s*recommended\s*[:.—-]\s*/i, '').replace(/^./, (c) => c.toUpperCase()) : o.description}</span>}</span>
  );
  const name = many ? q.question : S.focusActions;
  const rows = [...real.map((o) => ({ value: o.label, node: rowLabel(o) })), ...(q.allowText && real.length && !q.textWithOption ? [{ value: ELSE, node: rowLabel({ label: otherLabel }) }] : [])];
  const checked = (v: string) => (v === ELSE ? elseHere : a.options.includes(v));
  const typedBox = q.allowText && (elseHere || !real.length || q.textWithOption) && (
    real.length
      ? <Input className="rx-qelse" data-other aria-label={q.textWithOption ? S.dqOther : `${otherLabel}: ${q.question}`} placeholder={S.qElseHint} value={a.other} maxLength={4000} onChange={(_, d) => update(step, { other: d.value })} />
      : <Textarea className="rx-qelse" data-other aria-label={textLabel(step + 1, q.question)} placeholder={S.focusReplyHint} value={a.other} onChange={(_, d) => update(step, { other: d.value })} resize="vertical" />
  );
  // A note is a comment on the choice: it sits under the picked option, and an answer of the owner's own needs none. @req FR:reactor/decisions/card.note
  const noteBox = q.allowNote && (q.multi || !rows.length || a.options.length > 0 || !!a.note) && (noting[step] || a.note
    ? <Textarea className="rx-qelse" data-note aria-label={S.dqNote} placeholder={S.dqNote} value={a.note} onChange={(_, d) => update(step, { note: d.value })} resize="vertical" />
    : <Button size="small" appearance="transparent" className="rx-qnote" onClick={() => setNoting((n) => set(n, step, true))}>{S.dqAddNote}</Button>);
  const ready = missing.length === 0 && !busy;
  const back = () => setStep((s) => Math.max(0, s - 1));
  const send = () => { if (ready) onSend(questions.map((_, i) => answer(i)), questions.map((_, i) => ({ ...parts[i]!, other: typedOf(i) }))); };
  /** The key send: the chosen answers, with the recommended option where none is chosen. @req FR:reactor/focus/keys.accept.mod @req FR:reactor/focus/card.decision.default */
  const accept = () => {
    if (!sendRef) { send(); return; }
    if (busy) return;
    const rec = (i: number) => (questions[i]!.unsure ? [] : questions[i]!.options.filter((o) => o.recommended).map((o) => o.label).slice(0, questions[i]!.multi ? undefined : 1));
    const texts = questions.map((_, i) => answer(i) || rec(i).join(', '));
    if (texts.every(Boolean)) onSend(texts, questions.map((_, i) => (answer(i) ? { ...parts[i]!, other: typedOf(i) } : { ...parts[i]!, options: rec(i), other: '' })));
  };
  useEffect(() => {
    if (!sendRef) return undefined;
    sendRef.current = accept;
    return () => { sendRef.current = undefined; };
  });
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && onEscape) { e.stopPropagation(); onEscape(); return; }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); accept(); return; }
    if (e.altKey || e.metaKey || e.ctrlKey || TEXT(e)) return;
    // No single key chooses, moves, or opens: a focused option keeps its native keys, and its arrows move within the group. @req FR:reactor/decisions/use.keys.safe
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && q.multi) {
      const boxes = [...(root.current?.querySelectorAll<HTMLInputElement>('.rx-qopts input[type=checkbox]') ?? [])];
      const i = boxes.indexOf(document.activeElement as HTMLInputElement);
      if (i >= 0) { e.preventDefault(); boxes[(i + (e.key === 'ArrowDown' ? 1 : -1) + boxes.length) % boxes.length]?.focus(); }
    }
  };
  // A button, not a radio, so an arrow key never sends. @req FR:reactor/decisions/use.keys.safe
  if (quick && !many && !q.multi && real.length) {
    const pick = (label: string) => onSend([label], [{ options: [label], other: '', note: '' }]);
    return (
      <div ref={root} tabIndex={-1} className="rx-qc" data-testid={testIds?.question ?? 'question-card'} onKeyDown={keys}>
        {q.header && <span className="rx-askchip">{q.header}</span>}
        <h3 className="rx-qh" title={q.question}>{q.question}</h3>
        {q.context && <div className="rx-qctx" data-testid={testIds?.context}>{q.context}</div>}
        <div role="group" aria-label={S.focusActions} className="rx-qopts rx-qpicks">
          {real.map((o) => <Button key={o.label} appearance="secondary" onClick={() => pick(o.label)}>{rowLabel(o)}</Button>)}
          {q.allowText && <Button appearance="secondary" aria-expanded={elseHere} onClick={() => pickElse(true)}>{rowLabel({ label: otherLabel })}</Button>}
        </div>
        {elseHere && <form className="rx-qown" onSubmit={(e) => { e.preventDefault(); send(); }}>{typedBox}<Button type="submit" appearance="primary" disabled={!ready}>{sendLabel(1)}</Button></form>}
      </div>
    );
  }
  const shown = questions.map((_, i) => i).filter((i) => i !== step && (i < step || done[i]));
  return (
    <div ref={root} tabIndex={-1} className="rx-qc" data-testid={testIds?.question ?? 'question-card'} onKeyDown={keys}>
      {notice}
      {many && shown.length > 0 && (
        <ol className="rx-qsums" aria-label={S.qDone}>
          {shown.map((i) => (
            <li key={i}><button type="button" className="rx-qsum" onClick={() => setStep(i)}><span className="rx-qsumq">{questions[i]!.question}</span><span className="rx-qsuma">{answer(i) || S.qUnanswered}</span></button></li>
          ))}
        </ol>
      )}
      {many && (
        /* One segment for each question: filled when answered, and a click goes there. @req FR:reactor/decisions/card.layout.steps */
        <div className="rx-qsteps">
          {questions.map((x, i) => <button key={i} type="button" className="rx-qstep" aria-label={t('qProgress', { n: i + 1, m: questions.length })} title={x.question} aria-current={i === step ? 'step' : undefined} data-done={done[i] || undefined} onClick={() => setStep(i)} />)}
          <p className="rx-qprogress" aria-live="polite">{t('qProgress', { n: step + 1, m: questions.length })}</p>
        </div>
      )}
      {q.header && <span className="rx-askchip">{q.header}</span>}
      <h3 className={testIds?.ask ? 'rx-qh rx-fo-h3' : 'rx-qh'} title={q.question} {...(step === 0 && testIds?.ask ? { 'data-testid': testIds.ask } : {})}>{q.question}</h3>
      {q.context && <div className="rx-qctx" {...(step === 0 && testIds?.context ? { 'data-testid': testIds.context } : {})}>{q.context}</div>}
      {rows.length > 0 && (q.multi
        ? <div role="group" aria-label={name} className="rx-qopts">{rows.map((r) => <Fragment key={r.value}><Checkbox label={r.node} checked={checked(r.value)} onChange={(_, d) => (r.value === ELSE ? pickElse(!!d.checked) : choose(d.checked ? [...a.options, r.value] : a.options.filter((x) => x !== r.value)))} />{r.value === ELSE && elseHere && <div className="rx-qsub">{typedBox}</div>}</Fragment>)}</div>
        /* A click only selects; the one button sends. @req FR:reactor/decisions/card.select @req FR:reactor/decisions/use.keys.safe */
        : <RadioGroup aria-label={name} className="rx-qopts" value={a.options[0] ?? (elseHere ? ELSE : '')} onChange={(_, d) => (d.value === ELSE ? pickElse(true) : choose([d.value]))}>{rows.map((r) => <Fragment key={r.value}><Radio value={r.value} label={r.node} />{a.options[0] === r.value && noteBox && <div className="rx-qsub">{noteBox}</div>}{r.value === ELSE && elseHere && <div className="rx-qsub">{typedBox}</div>}</Fragment>)}</RadioGroup>)}
      {!elseHere && typedBox}
      {(q.multi || !rows.length || !a.options.length) && noteBox}
      <div className="rx-qact">
        {last || missing.length === 0
          ? <Button appearance="primary" data-primary {...(testIds?.send ? { 'data-testid': testIds.send } : {})} disabled={!ready} onClick={send}>{busy ? S.dqSending : sendLabel(questions.length)}</Button>
          : <Button appearance="primary" data-primary disabled={!done[step]} onClick={() => setStep(step + 1)}>{S.qNext}</Button>}
        {opens.map((o) => <Button key={o.label} appearance="secondary" onClick={() => onOpen?.()}>{o.label}</Button>)}
        {step > 0 && <Button appearance="subtle" onClick={back}>{S.ivBack}</Button>}
        {onSkip && <Button appearance="subtle" onClick={onSkip}>{skipLabel ?? S.chatAskSkip}</Button>}
        {actions}
      </div>
      {last && missing.length > 0 && many && <p className="rx-qmissing" role="status">{t('qMissing', { list: missing.join(', ') })}</p>}
      {error && <p className="rx-qerr" role="status" aria-live="polite">{error}</p>}
    </div>
  );
}
