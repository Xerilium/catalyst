/**
 * The sender of a chat message: its name and its mark. The marks are small shapes in the text color; the name always shows beside them.
 * @req FR:reactor/chat/who.automation
 * @req FR:reactor/chat/who.agents
 */
import type { ReactNode } from 'react';
import { Bot16Regular, Person16Regular } from './genesis';
import { ReactorMark } from './mark';
import type { ChatSender } from './chat';
import { S } from './strings';

const svg = (children: ReactNode) => <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false">{children}</svg>;

/** The mark of each sender; a robot for an agent with no mark of its own. */
export const MARKS: Record<ChatSender, ReactNode> = {
  owner: <Person16Regular aria-hidden />,
  // An atom: a core with an orbit.
  // The Reactor logo, which is also the avatar of Tori.
  // @req FR:reactor/chat/tori.look
  reactor: <ReactorMark className="rx-whologo" />,
  // An asterisk in braces, as the Reactor logo is an atom in braces.
  catalyst: svg(<><path d="M4.6 2C3.3 2 3 2.7 3 3.6v1.5c0 .9-.5 1.7-1.5 2.9 1 1.2 1.5 2 1.5 2.9v1.5c0 .9.3 1.6 1.6 1.6M11.4 2C12.7 2 13 2.7 13 3.6v1.5c0 .9.5 1.7 1.5 2.9-1 1.2-1.5 2-1.5 2.9v1.5c0 .9-.3 1.6-1.6 1.6" /><path d="M8 5.2v5.6M5.6 6.6l4.8 2.8M10.4 6.6L5.6 9.4" /></>),
  // A burst.
  claude: <></>,
  // A four-point star.
  gemini: svg(<path d="M8 1.5C8.6 5.2 10.8 7.4 14.5 8 10.8 8.6 8.6 10.8 8 14.5 7.4 10.8 5.2 8.6 1.5 8 5.2 7.4 7.4 5.2 8 1.5z" />),
  // A visor with two eyes.
  copilot: svg(<><rect x="2" y="4" width="12" height="8" rx="3.5" /><path d="M6 7.5v1.5M10 7.5v1.5" /></>),
  // A chevron prompt in a hexagon.
  codex: svg(<><path d="M8 1.5l5.8 3.3v6.4L8 14.5l-5.8-3.3V4.8z" /><path d="M5.8 6.5L8 8l-2.2 1.5M8.6 9.8h1.8" /></>),
  agent: <Bot16Regular aria-hidden />,
};
/** Claude and Catalyst are one sender: Claude that runs Catalyst is Catalyst. */
// @req FR:reactor/chat/who.merge
MARKS.claude = MARKS.catalyst;

const NAMES: Record<ChatSender, keyof typeof S> = { owner: 'chatYou', reactor: 'chatFromReactor', catalyst: 'chatFromCatalyst', claude: 'chatFromClaude', gemini: 'chatFromGemini', copilot: 'chatFromCopilot', codex: 'chatFromCodex', agent: 'chatAgent' };

/** The name of a sender as the chat shows it. */
export const senderName = (s: ChatSender): string => S[NAMES[s]];

/** The mark and the name of a sender; `name` replaces the name of the mark, as Tori does for the Reactor logo. */
export function Sender({ from, name }: { from: ChatSender; name?: string | undefined }) {
  return <span className="rx-who" data-sender={from}><span className="rx-whoi" data-testid="sender-icon" data-sender={from} aria-hidden>{MARKS[from]}</span><span className="rx-m">{name ?? senderName(from)}</span></span>;
}

/**
 * The sign that the agent works: a small spark that pulses and turns, with the word Thinking. It stands still when the owner asks for less motion.
 * @req FR:reactor/chat/read.look
 * @req FR:reactor/chat/think.still
 */
export function Thinking() {
  return (
    <span className="rx-think" role="status">
      <span className="rx-thinkspark" aria-hidden>{svg(<path d="M8 1.5C8.6 5.2 10.8 7.4 14.5 8 10.8 8.6 8.6 10.8 8 14.5 7.4 10.8 5.2 8.6 1.5 8 5.2 7.4 7.4 5.2 8 1.5z" fill="currentColor" stroke="none" />)}</span>
      <span className="rx-thinktext">{S.chatThinking}</span>
    </span>
  );
}
