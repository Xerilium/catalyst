/**
 * Whether the agent of a PR is there, as a dot and a label, the way Slack and Teams show a person: working, available (a session to resume), or offline.
 * @req FR:reactor/chat/presence.show
 */
import { useEffect, useState } from 'react';
import type { ChatHost, ChatPresence } from './chat';
import { S, t } from './strings';
import { PresenceIcon } from './chatBits';
import { Avatar } from './chatParts';
import { senderName } from './senders';

const WORDS: Record<ChatPresence, 'chatPresWorking' | 'chatPresAvailable' | 'chatPresOffline'> = { working: 'chatPresWorking', available: 'chatPresAvailable', offline: 'chatPresOffline' };

/** The dot and the label of a state. The dot is not the only signal: the label always shows. */
export function AgentPresence({ state, className }: { state: ChatPresence; className?: string }) {
  const label = S[WORDS[state]];
  return (
    <span className={className ? `rx-pres ${className}` : 'rx-pres'} data-state={state} role="status" aria-label={t('chatPresAria', { state: label })}>
      <PresenceIcon state={state} />
      <span className="rx-preslabel">{label}</span>
    </span>
  );
}

/** The presence of the agent of a PR, read now and every 15 seconds. */
export function usePresence(host: ChatHost | undefined, repo: string, prNumber: number): ChatPresence | undefined {
  return usePresenceOf(host, repo, prNumber).state;
}

/** The presence of the agent of a PR, and whether the agent waits for the owner (its session needs input). */
export function usePresenceOf(host: ChatHost | undefined, repo: string, prNumber: number): { state: ChatPresence | undefined; waiting: boolean } {
  const [state, setState] = useState<ChatPresence | undefined>(undefined);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!host?.presence) return;
    let on = true;
    const read = () => {
      host.presence!(repo, prNumber).then((s) => { if (on) setState(s); }).catch(() => undefined);
      void host.agents?.list().then((l) => { if (on) setWaiting(l.some((x) => x.prNumber === prNumber && !!x.needsInput && !x.gone)); }).catch(() => undefined);
    };
    read();
    const timer = setInterval(read, 15000);
    return () => { on = false; clearInterval(timer); };
  }, [host, repo, prNumber]);
  return { state, waiting };
}

/**
 * The agent of a PR as a coworker, the way Teams and Slack show a person: an avatar with a presence badge, a name, and a status line. The whole chip opens the chat.
 * @req FR:reactor/chat/presence.show
 * @req FR:reactor/chat/presence.show.offline
 */
export function AgentChip({ state, waiting, onOpen }: { state: ChatPresence; /** The agent waits for the owner. */ waiting?: boolean; onOpen: () => void }) {
  const name = senderName('catalyst');
  const status = waiting ? S.chatPresWaiting : state === 'working' ? S.chatPresStatusWorking : S[WORDS[state]];
  return (
    <button type="button" className="rx-agentchip" data-state={waiting ? 'waiting' : state} aria-label={t('chatAgentChip', { name, state: waiting ? S.chatPresWaiting : S[WORDS[state]] })} onClick={onOpen}>
      <Avatar from="catalyst" size={28} presence={state} />
      <span className="rx-agtxt"><b>{name}</b><span className="rx-m">{status}</span></span>
    </button>
  );
}

/** The agent of a PR for a card or a header: the chip, once the host knows the state. @req FR:reactor/chat/presence.show */
export function AgentTalk({ host, repo, prNumber, onOpen }: { host?: ChatHost; repo: string; prNumber: number; onOpen: () => void }) {
  const { state, waiting } = usePresenceOf(host, repo, prNumber);
  if (!host || !state) return null;
  return <AgentChip state={state} waiting={waiting} onOpen={onOpen} />;
}
