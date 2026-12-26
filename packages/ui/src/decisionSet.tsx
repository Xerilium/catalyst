/**
 * A question set of a PR, as the shared question card: the context, the options with what each does, the recommended option
 * preselected, a draft that is kept, and the answer posted through the decisions of the host. Chat questions and `REACTOR-QUESTION` sets both draw here.
 * @req FR:reactor/decisions/interview
 * @req FR:reactor/decisions/interview.steps
 * @req FR:reactor/decisions/interview.submit
 * @req FR:reactor/decisions/legacy.confidence
 * @req FR:reactor/chat/ask.card
 */
import type { ReactNode } from 'react';
import type { Answer, QuestionSet } from '@xerilium/catalyst-queue/question';
import { Button } from './genesis';
import { Context, useDecisions } from './decisionPanel';
import { QuestionCard, type CardAnswer } from './questionCard';
import { S, t } from './strings';
import type { Open } from './rows';

const toAnswers = (set: QuestionSet, parts: CardAnswer[]): Answer[] => set.questions.map((q, i) => ({
  question: q.id, options: parts[i]?.options ?? [], ...(parts[i]?.other.trim() ? { other: parts[i]!.other.trim() } : {}), ...(parts[i]?.note.trim() ? { note: parts[i]!.note.trim() } : {}),
}));

export function DecisionSet({ set, prKey, open, onDone, extra, onRestate }: {
  set: QuestionSet;
  prKey: string;
  open: Open;
  /** Runs after the answer is sent, with the answer as text. */
  onDone: (answer: string) => void;
  /** More buttons of the host, after the card. */
  extra?: ReactNode;
  /** Asks the AI to restate a question the reader was not sure of. */
  onRestate?: () => void;
}) {
  const api = useDecisions();
  const st = api?.status(set.id);
  const saved = api?.answers(set) ?? [];
  // The recommended option is preselected, unless the reader was not sure. @req FR:reactor/decisions/legacy.confidence
  const initial = set.questions.map((q) => {
    const a = saved.find((x) => x.question === q.id);
    if (a?.options.length || a?.other?.trim()) return { options: a.options, other: a.other ?? '', note: a.note ?? '' };
    const rec = q.unsure ? [] : q.options.filter((o) => o.recommended).map((o) => o.label);
    return { options: q.multiSelect ? rec : rec.slice(0, 1), other: '', note: '' };
  });
  return (
    <div className="rx-ds" role="group" aria-label={S.ivTitle}>
      {set.original && (
        <>
          <details className="rx-iv-orig"><summary>{S.ivOriginal}</summary><pre>{set.original}</pre></details>
          {onRestate && <Button size="small" appearance="secondary" onClick={onRestate}>{S.ivRestate}</Button>}
        </>
      )}
      <QuestionCard
        questions={set.questions.map((q) => ({
          question: q.question,
          ...(q.header ? { header: q.header } : {}),
          ...(q.context ? { context: <Context text={q.context} open={open} /> } : {}),
          options: q.options.map((o) => ({ label: o.label, recommended: o.recommended === true, description: [o.description, o.consequence, o.why ? t('dqWhy', { text: o.why }) : ''].filter(Boolean).join(' ') })),
          multi: q.multiSelect === true,
          allowText: q.allowOther === true,
          // A reply to the AI is a text that goes with its option. @req FR:reactor/decisions/structured.actions.reply
          textWithOption: set.action === 'comment',
          allowNote: true,
        }))}
        initial={initial}
        onChange={(parts) => api?.change(set, toAnswers(set, parts))}
        actions={extra}
        busy={!!st?.busy}
        error={st?.error}
        sendLabel={(n) => (n > 1 ? t('focusSendAnswers', { n }) : S.ivSubmit)}
        textLabel={(n) => t('focusReplyLabel', { n })}
        testIds={{ send: 'focus-submit', question: 'focus-dq', ask: 'focus-ask' }}
        onSend={(_text, parts) => {
          const answers = toAnswers(set, parts);
          void api?.submit(set, answers, set.state === 'stale', prKey).then((err) => {
            if (!err) onDone(answers.flatMap((a) => [...a.options, a.other ?? '']).map((x) => x.trim()).filter(Boolean).join(', '));
          });
        }}
      />
    </div>
  );
}
