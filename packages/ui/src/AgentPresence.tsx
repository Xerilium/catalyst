/**
 * Whether the agent of a PR is there, as a dot and a label, the way Slack and Teams show a person: working, available (a session to resume), or offline.
 * @req FR:reactor/chat/presence.show
 */
import { useEffect, useState } from 'react';
import type { ChatHost, ChatPresence } from './chat';
import { S, t } from './strings';
import { PresenceIcon } from './chatBits';
import { Card, CardHeader, Persona, Popover, PopoverSurface, PopoverTrigger } from './genesis';
import { Avatar } from './chatParts';
import type { ChatSender } from './chat';
import { repoName } from './board';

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

/** The Fluent presence status of a chip state. */
const BADGE: Record<ChatPresence | 'waiting', 'busy' | 'available' | 'offline' | 'away'> = { working: 'busy', available: 'available', offline: 'offline', waiting: 'away' };

/**
 * The agent of a PR as a coworker, the way Teams and Slack show a person: a Fluent Persona with its presence badge, a name, and a status line. The name is the one of the chat header.
 * A card with the details opens on hover. The whole chip opens the chat. Every place that shows the agent of a PR uses this one chip.
 * @req FR:reactor/chat/presence.show
 * @req FR:reactor/chat/presence.show.offline
 */
export function AgentChip({ name, state, waiting, onOpen, from = 'catalyst' }: { name: string; /** Whose mark the avatar shows, as in the chat feed. */ from?: ChatSender; state: ChatPresence; /** The agent waits for the owner. */ waiting?: boolean; onOpen: () => void }) {
  const status = waiting ? S.chatPresWaiting : state === 'working' ? S.chatPresStatusWorking : S[WORDS[state]];
  const shown = waiting ? 'waiting' : state;
  return (
    <Popover openOnHover openOnContext={false} mouseLeaveDelay={150} positioning="below-end" withArrow>
      <PopoverTrigger disableButtonEnhancement>
        <button type="button" className="rx-agentchip" data-state={shown} aria-label={t('chatAgentChip', { name, state: status })} onClick={onOpen}>
          <Persona name={name} secondaryText={status} presence={{ status: BADGE[shown] }} avatar={{ initials: null, icon: <Avatar from={from} size={24} />, color: 'neutral' }} size="small" />
        </button>
      </PopoverTrigger>
      <PopoverSurface role="dialog" aria-label={name} className="rx-agcard">
        <Card appearance="subtle"><CardHeader header={<b>{name}</b>} description={status} /><span className="rx-m">{S.chatAgentOpenTip}</span></Card>
      </PopoverSurface>
    </Popover>
  );
}

/** The agent of a PR for a card or a header: the chip, once the host knows the state. @req FR:reactor/chat/presence.show */
export function AgentTalk({ host, repo, prNumber, onOpen }: { host?: ChatHost; repo: string; prNumber: number; onOpen: () => void }) {
  const { state, waiting } = usePresenceOf(host, repo, prNumber);
  if (!host || !state) return null;
  return <AgentChip name={t('chatPrAgent', { repo: repoName(repo), n: prNumber })} state={state} waiting={waiting} onOpen={onOpen} />;
}
