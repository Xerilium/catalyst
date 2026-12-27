/**
 * Talk to an agent: the picker that opens its chat, and the unread count of the Chat icon.
 * @req FR:reactor/releases/engage.open
 * @req FR:reactor/releases/attention.badge
 */
import { createContext, useContext, useEffect, useState } from 'react';
import { PresenceDot } from './presence';
import { Button, ChatMultiple16Regular, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger } from './genesis';
import type { AgentInfo } from './agents';
import type { ChatHost } from './chat';
import { EN, S, t } from './strings';

/** Opens the chat of an agent from anywhere on the page: the release view, the Agents list, the switcher. @req FR:reactor/releases/engage.open */
export const AgentChat = createContext<{ open: (id: string) => void; host: ChatHost } | null>(null);
export const useAgentChat = () => useContext(AgentChat);

/** The name of a role for a person, else the fallback. @req FR:reactor/releases/agents.role */
export const roleLabel = (role: string | undefined, fallback: string): string => {
  if (!role) return fallback;
  const key = `agRole_${role.replace('-', '_')}`;
  return key in EN ? t(key as keyof typeof EN) : role;
};

/** The agents of a scope that still have a session. */
export function useAgents(host: ChatHost | undefined, scope?: string): AgentInfo[] {
  const [list, setList] = useState<AgentInfo[]>([]);
  useEffect(() => {
    let on = true;
    host?.agents?.list(scope).then((a) => { if (on) setList(a); }).catch(() => undefined);
    return () => { on = false; };
  }, [host, scope]);
  return list;
}

/**
 * `Chat with agent` for a release, repo or collection: one agent opens at once, several ask which one.
 * The release view, the sessions switcher, and the Agents list share it.
 * @req FR:reactor/releases/engage.open
 */
export function ChatWithAgent({ host, scope, onOpen, agents }: { host?: ChatHost | undefined; scope?: string | undefined; onOpen: (id: string) => void; /** The list when the caller has it already. */ agents?: AgentInfo[] | undefined }) {
  const loaded = useAgents(agents ? undefined : host, scope);
  const live = (agents ?? loaded).filter((a) => !a.gone);
  if (live.length === 0) return null;
  if (live.length === 1) {
    const a = live[0]!;
    return <Button size="small" appearance="subtle" icon={<ChatMultiple16Regular />} onClick={() => onOpen(a.id)}>{S.chatAgentWith}</Button>;
  }
  return (
    <Menu positioning={{ position: 'below', align: 'start' }}>
      <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" icon={<ChatMultiple16Regular />} aria-haspopup="menu">{S.chatAgentWith}</Button></MenuTrigger>
      <MenuPopover>
        <div className="rx-swask" role="presentation">{S.chatAgentPick}</div>
        <MenuList aria-label={S.chatAgentPick}>
          {live.map((a) => (
            <MenuItem key={a.id} className="rx-swit" icon={<PresenceDot state={a.presence ?? 'available'} className="rx-avb rx-swb" />} secondaryContent={roleLabel(a.role, '')} onClick={() => onOpen(a.id)}>
              <span className="rx-swref">{a.title}</span>
            </MenuItem>
          ))}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

/** The unread agent messages and Tori's in one count; the accent shows when any needs the owner. @req FR:reactor/releases/attention.badge.one */
export function useChatUnread(host: ChatHost | undefined, every = 15000): { count: number; needsYou: boolean; refresh: () => void } {
  const [state, setState] = useState({ count: 0, needsYou: false });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!host?.agents && !host?.tori) return undefined;
    let on = true;
    const load = async () => {
      const a = await host.agents?.unread().catch(() => undefined);
      const tori = await host.tori?.status().then((s) => s.unread ?? 0).catch(() => 0);
      if (on) setState({ count: (a?.count ?? 0) + (tori ?? 0), needsYou: (a?.needsYou ?? 0) > 0 });
    };
    void load();
    const id = setInterval(() => void load(), every);
    return () => { on = false; clearInterval(id); };
  }, [host, every, tick]);
  return { ...state, refresh: () => setTick((n) => n + 1) };
}

/** The label of the Chat icon with its count. */
export const unreadLabel = (count: number): string => (count > 0 ? t('chatUnreadN', { n: count }) : S.chatReactor);
