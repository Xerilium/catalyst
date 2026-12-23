/**
 * The sender of a chat message: its name and its mark. The marks are small shapes in the text color; the name always shows beside them.
 * @req FR:reactor/chat/who.automation
 * @req FR:reactor/chat/who.agents
 */
import type { ReactNode } from 'react';
import { Bot16Regular, Person16Regular } from './genesis';
import type { ChatSender } from './chat';
import { S } from './strings';

const svg = (children: ReactNode) => <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false">{children}</svg>;

/** The mark of each sender; a robot for an agent with no mark of its own. */
const MARKS: Record<ChatSender, ReactNode> = {
  owner: <Person16Regular aria-hidden />,
  // An atom: a core with an orbit.
  reactor: svg(<><circle cx="8" cy="8" r="1.6" fill="currentColor" /><ellipse cx="8" cy="8" rx="6.2" ry="2.6" /><ellipse cx="8" cy="8" rx="6.2" ry="2.6" transform="rotate(60 8 8)" /></>),
  // A flask.
  catalyst: svg(<><path d="M6 2h4M6.8 2v4.2L3 13a1 1 0 0 0 .9 1.5h8.2A1 1 0 0 0 13 13L9.2 6.2V2" /><path d="M4.8 10h6.4" /></>),
  // A burst.
  claude: svg(<path d="M8 1.5v13M1.5 8h13M3.4 3.4l9.2 9.2M12.6 3.4l-9.2 9.2" />),
  // A four-point star.
  gemini: svg(<path d="M8 1.5C8.6 5.2 10.8 7.4 14.5 8 10.8 8.6 8.6 10.8 8 14.5 7.4 10.8 5.2 8.6 1.5 8 5.2 7.4 7.4 5.2 8 1.5z" />),
  // A visor with two eyes.
  copilot: svg(<><rect x="2" y="4" width="12" height="8" rx="3.5" /><path d="M6 7.5v1.5M10 7.5v1.5" /></>),
  // A chevron prompt in a hexagon.
  codex: svg(<><path d="M8 1.5l5.8 3.3v6.4L8 14.5l-5.8-3.3V4.8z" /><path d="M5.8 6.5L8 8l-2.2 1.5M8.6 9.8h1.8" /></>),
  agent: <Bot16Regular aria-hidden />,
};

const NAMES: Record<ChatSender, keyof typeof S> = { owner: 'chatYou', reactor: 'chatFromReactor', catalyst: 'chatFromCatalyst', claude: 'chatFromClaude', gemini: 'chatFromGemini', copilot: 'chatFromCopilot', codex: 'chatFromCodex', agent: 'chatAgent' };

/** The name of a sender as the chat shows it. */
export const senderName = (s: ChatSender): string => S[NAMES[s]];

/** The mark and the name of a sender. */
export function Sender({ from }: { from: ChatSender }) {
  return <span className="rx-who" data-sender={from}><span className="rx-whoi" data-testid="sender-icon" data-sender={from} aria-hidden>{MARKS[from]}</span><span className="rx-m">{senderName(from)}</span></span>;
}
