/**
 * A question set of a PR, as the shared question card: the context, the links, the options with what each does, a note, a draft that is kept,
 * and the answer posted through the decisions of the host. Focus and the board row both draw here, and the answers live in the decisions of
 * the host, so two cards of one set agree. Chat questions and `REACTOR-QUESTION` sets both draw here.
 * @req FR:reactor/decisions/interview
 * @req FR:reactor/decisions/interview.steps
 * @req FR:reactor/decisions/interview.submit
 * @req FR:reactor/decisions/legacy.confidence
 * @req FR:reactor/decisions/panel.options
 * @req FR:reactor/decisions/panel.where.sync
 * @req FR:reactor/chat/ask.card
 */
import type { KeyboardEvent, ReactNode } from 'react';
import type { Answer, QuestionSet } from '@xerilium/catalyst-queue/question';
import { Button, Link } from './genesis';
import { Disclosure } from './disclosure';
import { Context, useDecisions } from './decisionPanel';
import { linkOpen } from './links';
import { QuestionCard, type CardAnswer, type SendRef } from './questionCard';
import { S, t } from './strings';
import type { Open } from './rows';

/** The answers for the host; a draft keeps the text as typed, a send trims it. */
const toAnswers = (set: QuestionSet, parts: CardAnswer[], trim = false): Answer[] => set.questions.map((q, i) => {
  const fix = (x: string | undefined) => (trim ? (x ?? '').trim() : x ?? '');
  const [other, note] = [fix(parts[i]?.other), fix(parts[i]?.note)] as [string, string];
  return { question: q.id, options: parts[i]?.options ?? [], ...(other.trim() ? { other } : {}), ...(note.trim() ? { note } : {}) };
});
/** One short line of context, with the rest folded. @req FR:reactor/decisions/card.shape */
function Brief({ text, open }: { text: string; open: Open }) {
  const [line = '', ...rest] = text.trim().split(/\n+|(?<=[.!?])\s+(?=[A-Z])/);
  const more = text.trim().slice(line.length).trim();
  return (
    <>
      <Context text={line} open={open} />
      {rest.length > 0 && <Disclosure label={S.ivMore}><Context text={more} open={open} /></Disclosure>}
    </>
  );
}
const host = (url: string) => { try { return new URL(url).host; } catch { return url; } };

/** A part of a description, ended, so two parts never run together. @req FR:reactor/decisions/card.layout */
const sentence = (text?: string) => { const x = text?.trim() ?? ''; return !x || /[.!?:…]$/.test(x) ? x : `${x}.`; };

export function DecisionSet({ set, prKey, open, onDone, onHold, sendRef, extra, onRestate, sendText, otherLabel, notice, onEscape, onKey, stale = set.state === 'stale' }: {
  set: QuestionSet;
  prKey: string;
  open: Open;
  /** Runs after the answer is sent, with the answer as text. */
  onDone?: (answer: string) => void;
  /** The host holds the send: it gets the answer as text and runs `send` when the hold ends. Nothing is posted before. @req FR:reactor/focus/undo.hold.answer */
  onHold?: (answer: string, send: () => Promise<void>) => void;
  sendRef?: SendRef;
  /** More buttons of the host, in the row of the card. */
  extra?: ReactNode;
  /** Asks the AI to restate a question the reader was not sure of. */
  onRestate?: () => void;
  /** The text of the Send button. */
  sendText?: string;
  otherLabel?: string;
  notice?: ReactNode;
  onEscape?: () => void;
  onKey?: (e: KeyboardEvent) => boolean;
  stale?: boolean;
}) {
  const api = useDecisions();
  const st = api?.status(set.id);
  const saved = api?.answers(set);
  const value: CardAnswer[] | undefined = saved && set.questions.map((q) => {
    const a = saved.find((x) => x.question === q.id);
    if (a?.options.length || a?.other?.trim() || a?.note?.trim()) return { options: a.options, other: a.other ?? '', note: a.note ?? '' };
    // No option is taken for the owner, not even the recommended one. @req FR:reactor/decisions/card.where
    return { options: [], other: '', note: '' };
  });
  return (
    <div className="rx-ds" role="group" aria-label={S.ivTitle}>
      {set.original && (
        <>
          <Disclosure className="rx-iv-orig" label={S.ivOriginal}><pre>{set.original}</pre></Disclosure>
          {onRestate && <Button size="small" appearance="secondary" onClick={onRestate}>{S.ivRestate}</Button>}
        </>
      )}
      <QuestionCard
        {...(sendRef ? { sendRef } : {})}
        questions={set.questions.map((q) => ({
          ...(q.unsure ? { unsure: true } : {}),
          question: q.question,
          ...(q.header ? { header: q.header } : {}),
          context: q.context || q.links?.length ? (
            <>
              {q.context && <Brief text={q.context} open={open} />}
              {q.links?.length ? <p className="rx-dq-links">{q.links.map((l) => <span key={l.url}><Link href={l.url} {...linkOpen(l.url, open)}>{l.label}</Link> <span className="rx-dq-host">({host(l.url)})</span> </span>)}</p> : null}
            </>
          ) : undefined,
          options: q.options.map((o) => ({ label: o.label, recommended: o.recommended === true, description: [o.description, o.consequence, o.why ? t('dqWhy', { text: o.why }) : ''].map(sentence).filter(Boolean).join(' ') })),
          multi: q.multiSelect === true,
          allowText: q.allowOther === true,
          // A reply to the AI is a text that goes with its option. @req FR:reactor/decisions/structured.actions.reply
          textWithOption: set.action === 'comment',
          allowNote: true,
        }))}
        {...(value ? { value } : {})}
        onChange={(parts) => api?.change(set, toAnswers(set, parts))}
        busy={!!st?.busy}
        error={st?.error}
        notice={notice ?? (stale ? <p className="rx-dq-stale" role="status">{S.dqStale}</p> : undefined)}
        {...(otherLabel ? { otherLabel } : {})}
        {...(onEscape ? { onEscape } : {})}
        {...(onKey ? { onKey } : {})}
        actions={extra}
        sendLabel={(n) => sendText ?? (stale ? S.dqAnswerAnyway : n > 1 ? t('focusSendAnswers', { n }) : S.ivSubmit)}
        textLabel={(n) => t('focusReplyLabel', { n })}
        testIds={{ send: 'focus-submit', question: 'focus-dq', ask: 'focus-ask' }}
        onSend={(_text, parts) => {
          const answers = toAnswers(set, parts, true);
          if (!api) return;
          const said = answers.flatMap((a) => [...a.options, a.other ?? '']).map((x) => x.trim()).filter(Boolean).join(', ');
          const send = async () => { const err = await api.submit(set, answers, stale, prKey); if (err) throw new Error(err); };
          if (onHold) onHold(said, send);
          // The card shows the cause of a failed send.
          else void send().then(() => onDone?.(said), () => undefined);
        }}
      />
      {st?.done && <p className="rx-dq-live" role="status" aria-live="polite">{S.dqPosted}</p>}
    </div>
  );
}
