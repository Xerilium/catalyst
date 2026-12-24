/**
 * Small parts of the chat: the presence icon, and the model and effort menu.
 * @req FR:reactor/chat/head.presence
 * @req FR:reactor/chat/composer.model
 */
import { Button, ChatMultiple16Regular, Menu, MenuDivider, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, Tooltip, ChevronDown16Regular } from './genesis';
import type { AgentInfo } from './agents';
import { roleLabel } from './agentsUi';
import type { ChatPresence } from './chat';
import { EFFORTS, MODELS, plain, wordsOf } from './models';
import { S, t } from './strings';

const STATE: Record<ChatPresence, string> = { working: S.chatPresWorking, available: S.chatPresAvailable, offline: S.chatPresOffline };

/** The presence as a full-size icon: an orb that flows while working, a solid disc when available, a ring when offline. */
/** The Reactor mark in one color: braces and an atom, as the nav draws it. @req FR:reactor/chat/tori.icon */
export function ToriIcon() {
  return (
    <svg className="rx-toriico" viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden data-testid="tori-icon">
      <path d="M6.5 3H5.6C4.5 3 4 3.6 4 4.7v2.2c0 1-.6 2-1.6 3.1 1 1.1 1.6 2.1 1.6 3.1v2.2c0 1.1.5 1.7 1.6 1.7h.9M13.5 3h.9c1.1 0 1.6.6 1.6 1.7v2.2c0 1 .6 2 1.6 3.1-1 1.1-1.6 2.1-1.6 3.1v2.2c0 1.1-.5 1.7-1.6 1.7h-.9" />
      <circle cx="10" cy="10" r="1.4" fill="currentColor" stroke="none" />
      <ellipse cx="10" cy="10" rx="3.6" ry="1.5" />
      <ellipse cx="10" cy="10" rx="3.6" ry="1.5" transform="rotate(60 10 10)" />
      <ellipse cx="10" cy="10" rx="3.6" ry="1.5" transform="rotate(120 10 10)" />
    </svg>
  );
}

export function PresenceIcon({ state, step }: { state: ChatPresence; step?: string | undefined }) {
  const label = step && state === 'working' ? t('chatPresWorkingStep', { step }) : state === 'offline' ? S.chatPresOfflineNo : STATE[state];
  return (
    <Tooltip relationship="label" content={label} positioning="below" withArrow>
      <span className="rx-presicon" data-presence={state} data-testid="presence-icon" role="img" aria-label={t('chatPresAria', { state: label })} tabIndex={0}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden focusable="false">
          {state === 'offline' ? <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.6" /> : <>
            <circle cx="8" cy="8" r="5.5" fill="currentColor" opacity={state === 'working' ? 0.28 : 1} />
            {state === 'working' && <path className="rx-presflux" d="M8 2.5a5.5 5.5 0 0 1 5.5 5.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
          </>}
        </svg>
      </span>
    </Tooltip>
  );
}

/** One PR agent session in the switcher. @req FR:reactor/chat/switch.list */
export interface SwitchItem { key: string; repo: string; number: number; presence: ChatPresence; status: string }

/**
 * A popover of the active and recent PR agent sessions, working first; a pick opens that PR on its Chat tab.
 * @req FR:reactor/chat/switch.list
 * @req FR:reactor/chat/switch.open
 */
export function SessionSwitcher({ items, current, onPick, agents = [], onAgent, currentAgent }: { items: SwitchItem[]; current?: string | undefined; onPick: (key: string) => void; /** The agents of the owner, after the PR sessions. @req FR:reactor/releases/engage.open */ agents?: AgentInfo[]; onAgent?: ((id: string) => void) | undefined; currentAgent?: string | undefined }) {
  const liveAgents = agents.filter((a) => !a.gone);
  const sorted = [...items].sort((a, b) => Number(b.presence === 'working') - Number(a.presence === 'working'));
  return (
    <Menu positioning={{ position: 'below', align: 'end' }}>
      <MenuTrigger disableButtonEnhancement><Button size="small" appearance="subtle" className="rx-tbb" icon={<ChatMultiple16Regular />} aria-label={S.chatSwitch} title={S.chatSwitch} aria-haspopup="menu" data-testid="session-switch" /></MenuTrigger>
      <MenuPopover>
        <MenuList>
          {sorted.length === 0 && liveAgents.length === 0 && <MenuItem disabled>{S.chatSwitchNone}</MenuItem>}
          {sorted.map((x) => (
            <MenuItem key={x.key} className="rx-swit" disabled={x.key.toLowerCase() === current?.toLowerCase()} onClick={() => onPick(x.key)}
              icon={<span className="rx-avb rx-swb" data-presence={x.presence} aria-hidden />}
              secondaryContent={x.presence === 'working' ? S.chatSwitchWorking : S.chatSwitchIdle}>
              <span className="rx-swref">{x.repo} #{x.number}</span> <span className="rx-swst">{x.status}</span>
            </MenuItem>
          ))}
          {liveAgents.length > 0 && <MenuDivider />}
          {liveAgents.map((a) => (
            <MenuItem key={a.id} className="rx-swit" data-agent={a.id} disabled={a.id === currentAgent} onClick={() => onAgent?.(a.id)}
              icon={<span className="rx-avb rx-swb" data-presence={a.presence ?? 'available'} aria-hidden />} secondaryContent={roleLabel(a.role, '')}>
              <span className="rx-swref">{a.title}</span>{(a.unread ?? 0) > 0 && <span className="rx-swun" data-level={a.level ?? 'fyi'}> {a.unread}</span>}
            </MenuItem>
          ))}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

const ORDER = ['haiku', 'sonnet', 'opus', 'fable'];
/** Models from small to capable, as one list. */
const SORTED = [...MODELS].sort((a, b) => ORDER.indexOf(a[0]) - ORDER.indexOf(b[0]));
const NOTE: Record<string, string> = { haiku: S.chatCapLess, opus: S.chatCapMore, fable: S.chatCapMore };

/** One pill and one menu for the model and the effort, as in Settings and in Claude. */
export function ModelMenu({ model, effort, defaultModel, defaultEffort, disabled, onPick }: { model?: string | undefined; effort?: string | undefined; defaultModel?: string | undefined; defaultEffort?: string | undefined; disabled: boolean; onPick: (p: { model?: string; effort?: string }) => void }) {
  const m = model || defaultModel;
  const e = effort || defaultEffort;
  const shown = [m ? wordsOf(MODELS, m) : S.chatModelDefault, e ? wordsOf(EFFORTS, e) : ''].filter(Boolean).join(' · ');
  return (
    <Menu positioning={{ position: 'above', align: 'end' }} checkedValues={{ model: [model || '_'], effort: [effort || '_'] }} onCheckedValueChange={(_, d) => { const v = d.checkedItems[0] === '_' ? '' : (d.checkedItems[0] ?? ''); onPick(d.name === 'model' ? { model: v } : { effort: v }); }}>
      <MenuTrigger disableButtonEnhancement>
        <button type="button" className="rx-modelpill" aria-label={S.chatModelEffort} title={S.chatModelEffort} disabled={disabled}><span>{shown}</span><ChevronDown16Regular aria-hidden /></button>
      </MenuTrigger>
      <MenuPopover><MenuList>
        <div className="rx-menuh" role="presentation">{S.chatModel}</div>
        <MenuItemRadio name="model" value="_" secondaryContent={defaultModel ? wordsOf(MODELS, defaultModel) : ''}>{S.chatModelDefault}</MenuItemRadio>
        {SORTED.map(([v, k]) => <MenuItemRadio key={v} name="model" value={v} {...(NOTE[v] ? { secondaryContent: NOTE[v] } : {})}>{plain(S[k])}</MenuItemRadio>)}
        <div className="rx-menuh" role="presentation">{S.chatEffort}</div>
        <MenuItemRadio name="effort" value="_" secondaryContent={defaultEffort ? wordsOf(EFFORTS, defaultEffort) : ''}>{S.chatEffortDefault}</MenuItemRadio>
        {EFFORTS.map(([v, k]) => <MenuItemRadio key={v} name="effort" value={v}>{plain(S[k])}</MenuItemRadio>)}
      </MenuList></MenuPopover>
    </Menu>
  );
}
