/**
 * A question that waits on the owner, as a normal message of its sender: the avatar and the name, then the question in markdown with its options in the bubble.
 * Reactor is the sender of its own questions, such as an approval. One question goes out on the click of an option; more step through one at a time.
 * A skip answers the agent as declined, so it never gets a silent no-answer.
 * @req FR:reactor/chat/ask.question
 * @req FR:reactor/chat/ask.decline
 * @req FR:reactor/chat/ask.card
 * @req FR:reactor/chat/ask.card.sender
 * @req FR:reactor/chat/tori.consent
 */
import type { ChatSender, ChatView } from './chat';
import { Avatar, cardName } from './chatParts';
import { Markdown } from './markdown';
import { Approval, QuestionCard } from './questionCard';
import { S } from './strings';

type Ask = NonNullable<ChatView['ask']>;
export function AskCard({ ask, who: agent, from: agentFrom = 'agent', open, send }: { ask: Ask; who: string; from?: ChatSender; open: Parameters<typeof Markdown>[0]['open']; send: (r: { answers: Record<string, string> } | { declined: true }) => void }) {
  const from = ask.from ?? agentFrom;
  const who = ask.from && ask.from !== agentFrom ? cardName(ask.from) : agent;
  const many = ask.questions.length > 1;
  const own = !many && ask.questions[0]?.fixed ? ask.questions[0] : undefined;
  return (
    // @req FR:reactor/chat/a11y.ask
    <div className="rx-chatmsg rx-askmsg" data-look="agent" role="group" aria-label={`${S.chatAskTitle} ${who}`} data-testid="chat-ask">
      <span className="rx-avslot"><Avatar from={from} size={24} /></span>
      <div className="rx-agenthead"><span className="rx-agentname">{who}</span></div>
      <div className="rx-bubble">
        {own ? <Approval q={{ question: own.question, options: own.options, context: own.context ? (own.md ? <Markdown text={own.context} open={open} rich /> : <div className="rx-qplain">{own.context}</div>) : undefined }} pick={(label) => send({ answers: { [own.question]: label } })} /> : <QuestionCard
          questions={ask.questions.map((q) => ({ question: q.question, ...(q.header ? { header: q.header } : {}), ...(q.context ? { context: <Markdown text={q.context} open={open} rich /> } : {}), options: q.options, multi: q.multiSelect === true, allowText: !q.fixed }))}
          quick
          sendLabel={(n) => (n > 1 ? S.chatAskSend : S.chatAskSendOne)}
          textLabel={(_n, q) => `${S.chatAskOther}: ${q}`}
          testIds={{ context: 'chat-ask-context' }}
          onSend={(a) => send({ answers: Object.fromEntries(ask.questions.map((q, i) => [q.question, a[i]!])) })}
          {...(many ? { onSkip: () => send({ declined: true }) } : {})}
        />}
      </div>
    </div>
  );
}
