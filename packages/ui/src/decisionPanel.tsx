/**
 * The answer panel of an AI question: full context, option cards, notes, and one Submit.
 * The row and the PR strip show the same panel and share one answer state.
 * @req FR:reactor/decisions/panel.where
 * @req FR:reactor/decisions/panel.content
 * @req FR:reactor/decisions/panel.options
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Answer, Question, QuestionSet } from '@xerilium/catalyst-queue/question';
import { answerProblem } from '@xerilium/catalyst-queue/question';
import { Button, Link } from './genesis';
import { Markdown } from './markdown';
import { linkOpen } from './links';
import { S, t } from './strings';
import { ApiError } from './host';
import type { Open } from './rows';

/** What the panel does with the host. */
export interface DecisionsApi {
  /** The answers of a set: the host draft until the owner changes them. */
  answers(set: QuestionSet): Answer[];
  change(set: QuestionSet, answers: Answer[]): void;
  /** Posts the answer; resolves with the plain cause when it fails. */
  submit(set: QuestionSet, answers: Answer[], stale?: boolean, key?: string): Promise<string | undefined>;
  dismiss(set: QuestionSet): Promise<void>;
  /** Opens the chat of the PR with a draft the owner sends. Absent for a PR with no chat. */
  discuss?(key: string, draft: string): void;
  /** The state a submit left: posted, or a failure. */
  status(id: string): { busy?: boolean; error?: string; done?: boolean } | undefined;
}
export const DecisionsContext = createContext<DecisionsApi | undefined>(undefined);
export const useDecisions = () => useContext(DecisionsContext);

/** A draft the owner sends in the chat: the question and its options. @req FR:reactor/decisions/panel.discuss */
export function discussDraft(set: QuestionSet): string {
  return set.questions.map((q) => [`${q.question}`, ...q.options.map((o, i) => `${i + 1}. ${o.label}${o.consequence ? ` (${o.consequence})` : ''}`)].join('\n')).join('\n\n');
}

const host = (url: string) => { try { return new URL(url).host; } catch { return url; } };
const NO_TEXT = (e: KeyboardEvent) => !(e.target instanceof HTMLElement) || !/^(INPUT|TEXTAREA)$/.test(e.target.tagName) || (e.target as HTMLInputElement).type === 'radio' || (e.target as HTMLInputElement).type === 'checkbox';
// @req FR:reactor/decisions/panel.options.other
const answered = (q: Question, a: Answer | undefined) => !!a && (a.options.length > 0 || (q.allowOther !== false && !!a.other?.trim()));
const LONG = 12;
/** Sets with an effect of their own have no Dismiss: the owner picks the option that leaves them. @req FR:reactor/decisions/structured.actions */
export const OWN_EFFECT = ['comment', 'followup', 'chat'];

/** The context of a question: Markdown, cut after 12 lines with Show more. @req FR:reactor/decisions/panel.content.long */
// @req FR:reactor/decisions/panel.content.markdown
export function Context({ text, open }: { text: string; open: Open }) {
  const [all, setAll] = useState(false);
  const lines = text.split('\n');
  const cut = lines.length > LONG && !all;
  return (
    <div className="rx-dq-ctx">
      <Markdown text={cut ? lines.slice(0, LONG).join('\n') : text} open={open} />
      {lines.length > LONG && <Button size="small" appearance="transparent" aria-expanded={all} onClick={() => setAll(!all)}>{all ? S.dqLess : S.dqMore}</Button>}
    </div>
  );
}

export function DecisionPanel({ set, open, prKey, idPrefix = 'dq' }: { set: QuestionSet; open: Open; /** The PR key `owner/repo#n`, for the chat. */ prKey: string; idPrefix?: string }) {
  const api = useDecisions();
  const [step, setStep] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const [confirmDismiss, setConfirmDismiss] = useState(false);
  const [review, setReview] = useState(false);
  const answers = api?.answers(set) ?? [];
  const st = api?.status(set.id);
  const many = set.questions.length > 1;
  const q = set.questions[step]!;
  const stale = set.state === 'stale';
  const closed = set.state === 'answered' || set.state === 'dismissed' || set.state === 'replaced';
  const mine = (id: string): Answer => answers.find((a) => a.question === id) ?? { question: id, options: [] };
  const patch = (id: string, p: Partial<Answer>) => api?.change(set, [...answers.filter((a) => a.question !== id), { ...mine(id), ...p }]);
  const missing = answerProblem(set, answers);
  const ready = !missing && !st?.busy;
  // @req FR:reactor/decisions/panel.options.multi
  const pick = (qq: Question, label: string) => {
    const a = mine(qq.id);
    patch(qq.id, { options: qq.multiSelect ? (a.options.includes(label) ? a.options.filter((x) => x !== label) : [...a.options, label]) : [label] });
  };
  const send = () => { if (ready) void api?.submit(set, answers, stale, prKey); };

  // @req FR:reactor/decisions/use.keys
  // @req FR:reactor/decisions/use.keys.move
  // @req FR:reactor/decisions/use.keys.submit
  const keys = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); send(); return; }
    if (e.key === 'Escape') { e.stopPropagation(); (root.current?.closest<HTMLElement>('[data-row]') ?? null)?.focus(); return; }
    if (!NO_TEXT(e) || e.altKey || e.metaKey || e.ctrlKey) return;
    if (/^[1-6]$/.test(e.key)) { const o = q.options[Number(e.key) - 1]; if (o) { e.preventDefault(); pick(q, o.label); } }
    else if (e.key === 'o') { e.preventDefault(); root.current?.querySelector<HTMLElement>('[data-other]')?.focus(); }
    else if (e.key === 'n') { e.preventDefault(); root.current?.querySelector<HTMLElement>('[data-note]')?.focus(); }
    else if (e.key === 'd' && api?.discuss) { e.preventDefault(); api.discuss(prKey, discussDraft(set)); }
    else if (e.key === '[') setStep((s) => Math.max(0, s - 1));
    else if (e.key === ']') setStep((s) => Math.min(set.questions.length - 1, s + 1));
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const boxes = [...(root.current?.querySelectorAll<HTMLInputElement>('input[data-opt]') ?? [])];
      const i = boxes.indexOf(document.activeElement as HTMLInputElement);
      if (i >= 0 && (q.multiSelect)) { e.preventDefault(); boxes[(i + (e.key === 'ArrowDown' ? 1 : -1) + boxes.length) % boxes.length]?.focus(); }
    }
  };

  // @req FR:reactor/decisions/panel.answered
  if (closed) {
    return (
      <section className="rx-dq" aria-label={S.dqTitle} data-state={set.state}>
        <p className="rx-dq-done">{set.state === 'answered' ? S.dqAnswered : set.state === 'dismissed' ? S.dqDismissed : S.dqReplaced}
          {set.answeredAt && <> <time dateTime={set.answeredAt}>{new Date(set.answeredAt).toLocaleString()}</time></>}
          {set.commentUrl && <> <Link href={set.commentUrl} {...linkOpen(set.commentUrl, open)}>{S.dqComment}</Link></>}</p>
        {set.questions.map((qq) => {
          const a = answers.find((x) => x.question === qq.id) ?? set.draft?.find((x) => x.question === qq.id);
          return <p key={qq.id} className="rx-dq-ro"><b>{qq.header}:</b> {[...(a?.options ?? []), a?.other?.trim()].filter(Boolean).join('; ') || '-'}{a?.note?.trim() ? ` (${a.note.trim()})` : ''}</p>;
        })}
      </section>
    );
  }

  // @req FR:reactor/decisions/panel.options.none
  // @req FR:reactor/decisions/use.aria
  const optCards = (qq: Question) => (
    <div role={qq.multiSelect ? 'group' : 'radiogroup'} aria-labelledby={`${idPrefix}-${set.id}-${qq.id}-q`} className="rx-dq-opts">
      {qq.options.map((o, i) => {
        const on = mine(qq.id).options.includes(o.label);
        return (
          <label key={o.label} className="rx-dq-opt" data-on={on || undefined} data-rec={o.recommended || undefined}>
            <input type={qq.multiSelect ? 'checkbox' : 'radio'} name={`${idPrefix}-${set.id}-${qq.id}`} data-opt checked={on} onChange={() => pick(qq, o.label)} aria-describedby={`${idPrefix}-${set.id}-${qq.id}-${i}`} />
            <span className="rx-dq-ot">
              <span className="rx-dq-key" aria-hidden>{i + 1}</span>
              <b>{o.label}</b>
              {o.recommended && <span className="rx-dq-rec"><span aria-hidden>★ </span>{S.dqRecommended}</span>}
              <span id={`${idPrefix}-${set.id}-${qq.id}-${i}`} className="rx-dq-od">{o.description}{o.why && <i> {t('dqWhy', { text: o.why })}</i>}{o.consequence && <i> {t('dqConsequence', { text: o.consequence })}</i>}</span>
            </span>
          </label>
        );
      })}
    </div>
  );

  const form = (qq: Question) => (
    <div key={qq.id} className="rx-dq-q" hidden={many && qq !== q}>
      <h4 id={`${idPrefix}-${set.id}-${qq.id}-q`}>{qq.header && many ? `${qq.header}: ` : ''}{qq.question}</h4>
      {qq.context && <Context text={qq.context} open={open} />}
      {qq.links?.length ? <p className="rx-dq-links">{qq.links.map((l) => <span key={l.url}><Link href={l.url} {...linkOpen(l.url, open)}>{l.label}</Link> <small>({host(l.url)})</small> </span>)}</p> : null}
      {optCards(qq)}
      {qq.allowOther !== false && (
        <label className="rx-dq-other">{S.dqOther}
          <input type="text" data-other value={mine(qq.id).other ?? ''} onChange={(e) => patch(qq.id, { other: e.target.value })} maxLength={4000} />
        </label>
      )}
      {/* @req FR:reactor/decisions/panel.options.note */}
      <label className="rx-dq-note">{S.dqNote}
        <textarea data-note rows={2} value={mine(qq.id).note ?? ''} onChange={(e) => patch(qq.id, { note: e.target.value })} maxLength={4000} />
      </label>
    </div>
  );

  return (
    <section ref={root} className="rx-dq" aria-label={S.dqTitle} data-legacy={set.legacy || undefined} onKeyDown={keys}>
      {stale && <p className="rx-dq-stale" role="status">{S.dqStale}</p>}
      {/* @req FR:reactor/decisions/panel.progress */}
      {many && (
        <ol className="rx-dq-steps" aria-label={t('dqProgress', { done: set.questions.filter((x) => answered(x, answers.find((a) => a.question === x.id))).length, n: set.questions.length })}>
          {set.questions.map((x, i) => (
            <li key={x.id}><button type="button" aria-current={i === step ? 'step' : undefined} onClick={() => { setStep(i); setReview(false); }}>
              {x.header}{answered(x, answers.find((a) => a.question === x.id)) ? ` (${S.dqDone})` : ''}</button></li>
          ))}
        </ol>
      )}
      {set.questions.map(form)}
      {/* @req FR:reactor/decisions/panel.review */}
      {many && review && <ul className="rx-dq-review" aria-label={S.dqReview}>{set.questions.map((x) => <li key={x.id}><b>{x.header}:</b> {[...(answers.find((a) => a.question === x.id)?.options ?? []), answers.find((a) => a.question === x.id)?.other?.trim()].filter(Boolean).join('; ') || S.dqUnanswered}</li>)}</ul>}
      <div className="rx-dq-act">
        {many && !review && <Button size="small" appearance="secondary" onClick={() => setReview(true)}>{S.dqReview}</Button>}
        <Button size="small" appearance="primary" disabledFocusable={!ready} onClick={send}>{stale ? S.dqAnswerAnyway : st?.busy ? S.dqSending : S.dqSubmit}</Button>
        {api?.discuss && <Button size="small" appearance="secondary" onClick={() => api.discuss!(prKey, discussDraft(set))}>{S.dqDiscuss}</Button>}
        {/* @req FR:reactor/decisions/panel.dismiss */}
        {(!OWN_EFFECT.includes(set.action as never) || set.source === 'chat') && confirmDismiss
          ? <><span>{S.dqDismissAsk}</span><Button size="small" appearance="secondary" onClick={() => void api?.dismiss(set)}>{S.dqDismissYes}</Button><Button size="small" appearance="subtle" onClick={() => setConfirmDismiss(false)}>{S.dqDismissNo}</Button></>
          : (!OWN_EFFECT.includes(set.action as never) || set.source === 'chat') && <Button size="small" appearance="subtle" onClick={() => setConfirmDismiss(true)}>{S.dqDismiss}</Button>}
      </div>
      <p className="rx-dq-live" role="status" aria-live="polite">{st?.error ?? (st?.done ? S.dqPosted : stale ? '' : missing && many ? '' : '')}</p>
      {st?.error && <Button size="small" appearance="secondary" onClick={send}>{S.dqTryAgain}</Button>}
    </section>
  );
}

/** Keeps the answers of every set in one place, so the row and the strip agree, and saves a draft after 400 ms. @req FR:reactor/decisions/panel.where.sync */
export function DecisionsProvider({ post, discuss, onChange, act, children }: { /** Runs the effect of a set with an action; answers the plain cause when it fails. @req FR:reactor/decisions/structured.actions */ act?: (set: QuestionSet, answers: Answer[], key?: string) => Promise<string | undefined>; post: (path: string, body?: Record<string, unknown>) => Promise<Record<string, unknown>>; discuss?: (key: string, draft: string) => void; onChange?: () => void; children: ReactNode }) {
  // @req FR:reactor/decisions/panel.discuss.back
  // @req FR:reactor/decisions/draft.restore
  const [local, setLocal] = useState<Record<string, Answer[]>>({});
  const [state, setState] = useState<Record<string, { busy?: boolean; error?: string; done?: boolean }>>({});
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  useEffect(() => () => { for (const x of Object.values(timers.current)) clearTimeout(x); }, []);
  const api = useMemo<DecisionsApi>(() => ({
    answers: (set) => local[set.id] ?? set.draft ?? [],
    change(set, answers) {
      setLocal((l) => ({ ...l, [set.id]: answers }));
      clearTimeout(timers.current[set.id]);
      if (set.action && OWN_EFFECT.includes(set.action)) return;
      timers.current[set.id] = setTimeout(() => { void post(`/api/decisions/${encodeURIComponent(set.id)}/draft`, { answers }).catch(() => undefined); }, 400);
    },
    async submit(set, answers, stale, key) {
      setState((s) => ({ ...s, [set.id]: { busy: true } }));
      try {
        // A question of a chat goes to the host, which hands it to the waiting tool call. @req FR:reactor/chat/ask.decision
        if (set.action && act && set.source !== 'chat') {
          const why = await act(set, answers, key);
          if (why) throw new Error(why);
          setState((s) => ({ ...s, [set.id]: { done: true } }));
          onChange?.();
          return undefined;
        }
        await post(`/api/decisions/${encodeURIComponent(set.id)}/answer`, { answers, ...(stale ? { stale: true } : {}) });
        setState((s) => ({ ...s, [set.id]: { done: true } }));
        onChange?.();
        return undefined;
      } catch (e) {
        const raw = e instanceof Error ? e.message : String(e);
        // The chat no longer holds the question: say so calmly and read the board again. @req FR:reactor/chat/ask.decision
        const gone = set.source === 'chat' && e instanceof ApiError && (e.status === 409 || e.status === 404);
        if (gone) onChange?.();
        const message = gone ? S.dqChatGone : raw;
        setState((s) => ({ ...s, [set.id]: { error: message } }));
        return message;
      }
    },
    async dismiss(set) { if (set.action && OWN_EFFECT.includes(set.action) && set.source !== 'chat') return; await post(`/api/decisions/${encodeURIComponent(set.id)}/dismiss`, {}).catch(() => undefined); onChange?.(); },
    ...(discuss ? { discuss } : {}),
    status: (id) => state[id],
  }), [local, state, post, discuss, onChange, act]);
  return <DecisionsContext.Provider value={api}>{children}</DecisionsContext.Provider>;
}

