/**
 * Whether the agent of a PR is there, as a dot and a label, the way Slack and Teams show a person: working, available (a session to resume), or offline.
 * @req FR:reactor/chat/presence.show
 */
import { useEffect, useState } from 'react';
import { Button } from './genesis';
import type { ChatHost, ChatPresence } from './chat';
import { S, t } from './strings';
import { PresenceIcon } from './chatBits';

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

/**
 * The inline way to talk to the agent of a PR, for a card: the state and one button. Offline starts a session from the PR context on the first message.
 * @req FR:reactor/chat/presence.show
 * @req FR:reactor/chat/presence.show.offline
 */
export function AgentTalk({ host, repo, prNumber, onOpen }: { host?: ChatHost; repo: string; prNumber: number; onOpen: () => void }) {
  const [state, setState] = useState<ChatPresence | undefined>(undefined);
  useEffect(() => {
    if (!host?.presence) return;
    let on = true;
    const read = () => { host.presence!(repo, prNumber).then((s) => { if (on) setState(s); }).catch(() => undefined); };
    read();
    const timer = setInterval(read, 15000);
    return () => { on = false; clearInterval(timer); };
  }, [host, repo, prNumber]);
  if (!host) return null;
  return (
    <span className="rx-talk">
      {state && <AgentPresence state={state} />}
      <Button size="small" appearance="subtle" onClick={onOpen}>{state === 'offline' ? S.chatTalkStart : S.chatTalk}</Button>
    </span>
  );
}
