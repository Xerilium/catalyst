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
import { DecisionSet } from './decisionSet';
import { Markdown } from './markdown';
import { linkOpen } from './links';
import { S, t } from './strings';
import { ApiError } from './host';
import type { Open } from './rows';
import { errorText } from './errorText';
import { fullTimeText } from './format';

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

export function DecisionPanel({ set, open, prKey }: { set: QuestionSet; open: Open; /** The PR key `owner/repo#n`, for the chat. */ prKey: string; idPrefix?: string }) {
  const api = useDecisions();
  const root = useRef<HTMLElement>(null);
  const [confirmDismiss, setConfirmDismiss] = useState(false);
  const closed = set.state === 'answered' || set.state === 'dismissed' || set.state === 'replaced';
  const answers = api?.answers(set) ?? [];

  // @req FR:reactor/decisions/panel.answered
  if (closed) {
    return (
      <section className="rx-dq" aria-label={S.dqTitle} data-state={set.state}>
        <p className="rx-dq-done">{set.state === 'answered' ? S.dqAnswered : set.state === 'dismissed' ? S.dqDismissed : S.dqReplaced}
          {set.answeredAt && <> <time dateTime={set.answeredAt}>{fullTimeText(set.answeredAt)}</time></>}
          {set.commentUrl && <> <Link href={set.commentUrl} {...linkOpen(set.commentUrl, open)}>{S.dqComment}</Link></>}</p>
        {set.questions.map((qq) => {
          const a = answers.find((x) => x.question === qq.id) ?? set.draft?.find((x) => x.question === qq.id);
          return <p key={qq.id} className="rx-dq-ro"><b>{qq.header}:</b> {[...(a?.options ?? []), a?.other?.trim()].filter(Boolean).join('; ') || '-'}{a?.note?.trim() ? ` (${a.note.trim()})` : ''}</p>;
        })}
      </section>
    );
  }

  const dismissable = !OWN_EFFECT.includes(set.action as never) || set.source === 'chat';
  return (
    <section ref={root} className="rx-dq" aria-label={S.dqTitle} data-legacy={set.legacy || undefined}>
      <DecisionSet
        set={set} prKey={prKey} open={open} preselect={false} sendText={set.state === 'stale' ? S.dqAnswerAnyway : S.dqSubmit} otherLabel={S.dqOther}
        // Esc returns to the row. @req FR:reactor/decisions/use.keys
        onEscape={() => (root.current?.closest<HTMLElement>('[data-row]') ?? null)?.focus()}
        // D asks the AI. @req FR:reactor/decisions/panel.discuss
        onKey={(e) => { if (e.key === 'd' && api?.discuss) { api.discuss(prKey, discussDraft(set)); return true; } return false; }}
        extra={
          <>
            {api?.discuss && <Button size="small" appearance="secondary" onClick={() => api.discuss!(prKey, discussDraft(set))}>{S.dqDiscuss}</Button>}
            {/* @req FR:reactor/decisions/panel.dismiss */}
            {dismissable && (confirmDismiss
              ? <><span>{S.dqDismissAsk}</span><Button size="small" appearance="secondary" onClick={() => void api?.dismiss(set)}>{S.dqDismissYes}</Button><Button size="small" appearance="subtle" onClick={() => setConfirmDismiss(false)}>{S.dqDismissNo}</Button></>
              : <Button size="small" appearance="subtle" onClick={() => setConfirmDismiss(true)}>{S.dqDismiss}</Button>)}
          </>
        }
      />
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
        const raw = errorText(e);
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

