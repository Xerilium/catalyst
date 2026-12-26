/**
 * The interview of the decision panel: one question at a time, with the context, the progress, Back and Next, the recommended option preselected, and a review before Submit.
 * It walks every set it gets, one PR after another, and posts one comment for each set.
 * @req FR:reactor/decisions/interview
 * @req FR:reactor/decisions/interview.steps
 * @req FR:reactor/decisions/interview.submit
 * @req FR:reactor/decisions/interview.all
 */
import { createContext, useContext, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Answer, Question, QuestionSet } from '@xerilium/catalyst-queue/question';
import { answerProblem } from '@xerilium/catalyst-queue/question';
import { Button } from './genesis';
import { Context, useDecisions } from './decisionPanel';
import { S, t } from './strings';
import type { Open } from './rows';

export interface InterviewItem { set: QuestionSet; prKey: string; /** The name of the PR for the title. */ label: string }

/** Starts an interview for these PR keys; absent where no interview can open. @req FR:reactor/decisions/interview.where */
export const InterviewContext = createContext<{ start(keys: string[]): void; /** True when the PR has an open question. */ has(key: string): boolean } | undefined>(undefined);
export const useInterview = () => useContext(InterviewContext);

const TEXT = (e: KeyboardEvent) => e.target instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(e.target.tagName) && !/^(radio|checkbox)$/.test((e.target as HTMLInputElement).type);

/**
 * The interview of one or more question sets. It has no review page: the last question holds Submit, with Back and a short list of the answers, and a set with one question shows Submit at once.
 * In Focus it draws inline in the card; `onClose` runs after the last set is sent.
 * @req FR:reactor/decisions/interview.submit
 */
export function DecisionInterview({ items, open, onClose, inline, extra, onSkip, onRestate }: { items: InterviewItem[]; open: Open; onClose: (answer?: string) => void; /** Leaves the item as it is: no action and no comment. Runs after the last question. @req FR:reactor/decisions/interview.skip */ onSkip?: () => void; /** Asks the AI to restate its question as a block. @req FR:reactor/decisions/legacy.confidence */ onRestate?: () => void; /** Draws in the page, not as a dialog over it. @req FR:reactor/focus/card.decision */ inline?: boolean; /** The buttons that share the action row with Submit while inline: Skip and the overflow. @req FR:reactor/focus/layout.actions.one */ extra?: ReactNode }) {
  const api = useDecisions();
  const [at, setAt] = useState(0);
  const [qi, setQi] = useState(0);
  const [note, setNote] = useState(false);
  /** The Focus card gives its own action row, so the footer keeps only Submit. */
  const slim = !!inline && !!extra;
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { root.current?.focus(); }, [at, qi]);
  const item = items[at];
  const set = item?.set;
  const total = items.reduce((n, i) => n + i.set.questions.length, 0);
  const before = items.slice(0, at).reduce((n, i) => n + i.set.questions.length, 0);
  const last = !!set && qi >= set.questions.length - 1;
  const q: Question | undefined = set?.questions[qi];
  const answers = set ? api?.answers(set) ?? [] : [];
  const mine = (id: string): Answer => answers.find((a) => a.question === id) ?? { question: id, options: [] };
  const patch = (id: string, p: Partial<Answer>) => set && api?.change(set, [...answers.filter((a) => a.question !== id), { ...mine(id), ...p }]);
  // The recommended option is preselected, and the owner confirms it with Next. @req FR:reactor/decisions/interview.steps
  useEffect(() => {
    // A question the reader was not sure of preselects nothing. @req FR:reactor/decisions/legacy.confidence
    if (!q || !set || q.unsure) return;
    const a = answers.find((x) => x.question === q.id);
    const rec = q.options.filter((o) => o.recommended).map((o) => o.label);
    if (!a?.options.length && !a?.other?.trim() && rec.length) api?.change(set, [...answers.filter((x) => x.question !== q.id), { ...mine(q.id), options: q.multiSelect ? rec : rec.slice(0, 1) }]);
  }, [at, qi]); // eslint-disable-line react-hooks/exhaustive-deps
  const st = set ? api?.status(set.id) : undefined;
  if (!item || !set) return null;

  const pick = (qq: Question, label: string) => { const a = mine(qq.id); patch(qq.id, { options: qq.multiSelect ? (a.options.includes(label) ? a.options.filter((x) => x !== label) : [...a.options, label]) : [label] }); };
  const ok = (qq: Question) => { const a = mine(qq.id); return a.options.length > 0 || (qq.allowOther !== false && !!a.other?.trim()); };
  const next = () => { if (q && ok(q)) setQi(qi + 1); };
  const skip = () => { if (!last) setQi(qi + 1); else if (at + 1 < items.length) { setAt(at + 1); setQi(0); } else (onSkip ?? onClose)(); };
  const back = () => { if (qi > 0) setQi(qi - 1); else if (at > 0) { setAt(at - 1); setQi(items[at - 1]!.set.questions.length); } };
  const submit = async () => {
    if (answerProblem(set, answers) || st?.busy) return;
    const err = await api?.submit(set, answers, set.state === 'stale', item.prKey);
    if (err) return;
    if (at + 1 < items.length) { setAt(at + 1); setQi(0); } else onClose(answers.flatMap((a) => [...a.options, a.other ?? '']).map((x) => x.trim()).filter(Boolean).join(', '));
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { if (inline) return; e.stopPropagation(); onClose(); return; }
    if (TEXT(e) || e.altKey || e.metaKey || e.ctrlKey) return;
    if (q && /^[1-6]$/.test(e.key)) { const o = q.options[Number(e.key) - 1]; if (o) { e.preventDefault(); pick(q, o.label); } }
    else if (e.key === 'Enter' || e.key === 'ArrowRight') { e.preventDefault(); if (last) void submit(); else next(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); back(); }
  };
  const id = `iv-${set.id}-${qi}`;
  return (
    <div className={inline ? 'rx-iv-inline' : 'rx-iv-scrim'}>
      <div ref={root} className="rx-iv" {...(inline ? { role: 'group' } : { role: 'dialog', 'aria-modal': 'true' as const })} aria-label={S.ivTitle} tabIndex={-1} onKeyDown={keys}>
        <header className="rx-iv-h">
          <span className="rx-iv-pr">{item.label}</span>
          {total > 1 && <span className="rx-iv-n">{t('ivOf', { n: Math.min(total, before + Math.min(qi, set.questions.length - 1) + 1), total })}</span>}
          {!inline && <Button size="small" appearance="subtle" onClick={() => onClose()}>{S.ivClose}</Button>}
        </header>
        {q && (
          <div className="rx-iv-q">
            {(set.original || q.unsure) && (
              <>
                <details className="rx-iv-orig"><summary>{S.ivOriginal}</summary><pre>{set.original}</pre></details>
                {onRestate && <Button size="small" appearance="secondary" onClick={onRestate}>{S.ivRestate}</Button>}
              </>
            )}
            <h3 id={`${id}-q`} {...(slim ? { className: 'rx-fo-h3', title: q.question } : {})}>{q.question}</h3>
            {q.context && <Context text={q.context} open={open} />}
            <div role={q.multiSelect ? 'group' : 'radiogroup'} aria-labelledby={`${id}-q`} className="rx-dq-opts">
              {q.options.map((o, i) => {
                const on = mine(q.id).options.includes(o.label);
                return (
                  <label key={o.label} className="rx-dq-opt" data-on={on || undefined} data-rec={o.recommended || undefined}>
                    <input type={q.multiSelect ? 'checkbox' : 'radio'} name={id} checked={on} onChange={() => pick(q, o.label)} />
                    <span className="rx-dq-ot">
                      <span className="rx-dq-key" aria-hidden>{i + 1}</span><b>{o.label}</b>
                      {o.recommended && <span className="rx-dq-rec">{!slim && <span aria-hidden>★ </span>}{S.dqRecommended}</span>}
                      <span className="rx-dq-od">{o.description}{slim ? (o.consequence ? <>{o.description ? ' ' : ''}{o.consequence}</> : null) : <>{o.why && <i> {t('dqWhy', { text: o.why })}</i>}{o.consequence && <i> {t('dqConsequence', { text: o.consequence })}</i>}</>}</span>
                    </span>
                  </label>
                );
              })}
            </div>
            {(slim ? q.allowOther === true : q.allowOther !== false) && <label className="rx-dq-other">{S.dqOther}<input type="text" value={mine(q.id).other ?? ''} onChange={(e) => patch(q.id, { other: e.target.value })} maxLength={4000} /></label>}
            {slim && !note && !mine(q.id).note ? <Button size="small" appearance="transparent" className="rx-dq-addnote" onClick={() => setNote(true)}>{S.dqAddNote}</Button> : <label className="rx-dq-note">{S.dqNote}<textarea rows={2} value={mine(q.id).note ?? ''} onChange={(e) => patch(q.id, { note: e.target.value })} maxLength={4000} /></label>}
          </div>
        )}
        {last && set.questions.length > 1 && (
          <ul className="rx-dq-review" aria-label={S.ivReviewTitle}>
            {set.questions.map((x) => <li key={x.id}><b>{x.header}:</b> {[...mine(x.id).options, mine(x.id).other?.trim()].filter(Boolean).join('; ') || '-'}{mine(x.id).note?.trim() ? ` (${mine(x.id).note!.trim()})` : ''}</li>)}
          </ul>
        )}
        <footer className="rx-iv-f">
          {!slim && <Button size="small" appearance="secondary" disabled={at === 0 && qi === 0} onClick={back}>{S.ivBack}</Button>}
          {!slim && <Button size="small" appearance="subtle" className="rx-iv-skip" onClick={skip}>{S.ivSkip}</Button>}
          {/* @req FR:reactor/decisions/interview.submit.last */}
          {/* @req FR:reactor/decisions/interview.submit.single */}
          {last
            ? <Button size="small" appearance="primary" disabledFocusable={!!answerProblem(set, answers) || !!st?.busy} onClick={() => void submit()}>{st?.busy ? S.dqSending : S.ivSubmit}</Button>
            : <Button size="small" appearance="primary" disabledFocusable={!q || !ok(q)} onClick={next}>{S.ivNext}</Button>}
          {slim && extra}
          {slim && !(at === 0 && qi === 0) && <Button size="small" appearance="subtle" className="rx-iv-back" onClick={back}>{S.ivBack}</Button>}
        </footer>
        <p className="rx-dq-live" role="status" aria-live="polite">{st?.error ?? ''}</p>
      </div>
    </div>
  );
}
