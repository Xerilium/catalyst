/**
 * A question of the agent, as a card in the thread: the options of each question, a free-text answer, Send answers, and Skip.
 * A skip answers the agent as declined, so it never gets a silent no-answer.
 * @req FR:reactor/chat/ask.question
 * @req FR:reactor/chat/ask.decline
 */
import { useState } from 'react';
import { Button } from './genesis';
import type { ChatView } from './chat';
import { S } from './strings';

type Ask = NonNullable<ChatView['ask']>;

export function AskCard({ ask, who, send }: { ask: Ask; who: string; send: (r: { answers: Record<string, string> } | { declined: true }) => void }) {
  /** The labels picked for each question, and the text typed for it. */
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const value = (q: Ask['questions'][number]) => {
    const text = (other[q.question] ?? '').trim();
    return text ? text : (picked[q.question] ?? []).join(', ');
  };
  const ready = ask.questions.every((q) => !!value(q));
  const pick = (q: Ask['questions'][number], label: string) => {
    setOther((o) => ({ ...o, [q.question]: '' }));
    setPicked((p) => {
      const now = p[q.question] ?? [];
      return { ...p, [q.question]: q.multiSelect ? (now.includes(label) ? now.filter((x) => x !== label) : [...now, label]) : [label] };
    });
  };
  return (
    // @req FR:reactor/chat/a11y.ask
    <div className="rx-qcard" role="group" aria-label={`${S.chatAskTitle} ${who}`} data-testid="chat-ask">
      <div className="rx-askhead">{S.chatAskTitle} {who}</div>
      {ask.questions.map((q, n) => (
        <fieldset className="rx-askq" key={`${n}${q.question}`}>
          <legend>{q.header && <span className="rx-askchip">{q.header}</span>}<span className="rx-asktext">{q.question}</span></legend>
          {q.options.map((o) => (
            <label className="rx-askopt" key={o.label}>
              <input type={q.multiSelect ? 'checkbox' : 'radio'} name={`q${n}`} checked={!other[q.question]?.trim() && (picked[q.question] ?? []).includes(o.label)} onChange={() => pick(q, o.label)} />
              <span><span className="rx-askopt-label">{o.label}</span>{o.description && <span className="rx-askopt-desc">{o.description}</span>}</span>
            </label>
          ))}
          <input type="text" className="rx-askother" aria-label={`${S.chatAskOther}: ${q.question}`} placeholder={S.chatAskOther} value={other[q.question] ?? ''} onChange={(e) => setOther((o) => ({ ...o, [q.question]: e.target.value }))} />
        </fieldset>
      ))}
      <div className="rx-askact">
        <Button appearance="primary" disabled={!ready} onClick={() => send({ answers: Object.fromEntries(ask.questions.map((q) => [q.question, value(q)])) })}>{S.chatAskSend}</Button>
        <Button appearance="subtle" onClick={() => send({ declined: true })}>{S.chatAskSkip}</Button>
      </div>
    </div>
  );
}
