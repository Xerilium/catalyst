/**
 * A question of the agent, as a card in the thread: a header with the avatar and the name of the agent, then the shared question card.
 * A skip answers the agent as declined, so it never gets a silent no-answer.
 * @req FR:reactor/chat/ask.question
 * @req FR:reactor/chat/ask.decline
 * @req FR:reactor/chat/ask.card
 * @req FR:reactor/chat/tori.consent
 */
import type { ChatSender, ChatView } from './chat';
import { Avatar } from './chatParts';
import { QuestionCard } from './questionCard';
import { S } from './strings';

type Ask = NonNullable<ChatView['ask']>;

export function AskCard({ ask, who, from = 'agent', send }: { ask: Ask; who: string; from?: ChatSender; send: (r: { answers: Record<string, string> } | { declined: true }) => void }) {
  return (
    // @req FR:reactor/chat/a11y.ask
    <div className="rx-qcard" role="group" aria-label={`${S.chatAskTitle} ${who}`} data-testid="chat-ask">
      <div className="rx-askhead"><Avatar from={from} size={24} /><span>{S.chatAskTitle} <b className="rx-agentname">{who}</b></span></div>
      <QuestionCard
        questions={ask.questions.map((q) => ({ question: q.question, ...(q.header ? { header: q.header } : {}), ...(q.context ? { context: <div className="rx-qplain">{q.context}</div> } : {}), options: q.options, multi: q.multiSelect === true, allowText: true }))}
        sendLabel={() => S.chatAskSend}
        textLabel={(_n, q) => `${S.chatAskOther}: ${q}`}
        testIds={{ context: 'chat-ask-context' }}
        onSend={(a) => send({ answers: Object.fromEntries(ask.questions.map((q, i) => [q.question, a[i]!])) })}
        onSkip={() => send({ declined: true })}
      />
    </div>
  );
}
