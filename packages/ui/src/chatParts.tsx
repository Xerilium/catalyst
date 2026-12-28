/**
 * The parts of the chat feed: the avatar with its presence badge, the tool step icons and words, and the sender words.
 * @req FR:reactor/chat/read.look
 * @req FR:reactor/chat/read.steps
 * @req FR:reactor/chat/head.presence
 */
import type { ReactNode } from 'react';
import { useState } from 'react';
import { ArrowDown12Regular, Button, FluentAvatar, Checkmark16Regular, ChevronRight16Regular, Copy16Regular } from './genesis';
import type { ChatMessage, ChatPresence, ChatSender } from './chat';
import { MARKS, senderName } from './senders';
import { S, t } from './strings';
import { repoName } from './board';

/** The Copy message button of a finished agent message; it shows on hover and focus. @req FR:reactor/chat/read.copy */
export function CopyMessage({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  const label = done ? S.chatCopied : S.chatCopyMsg;
  return <Button size="small" appearance="subtle" className="rx-msgcopy" icon={done ? <Checkmark16Regular /> : <Copy16Regular />} aria-label={label} title={label} onClick={() => { void navigator.clipboard?.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }} />;
}

/**
 * The one avatar of every sender: the Fluent Avatar holding the mark of the sender, with a presence dot when presence applies. Tori has the Reactor logo on the brand gradient.
 * @req FR:reactor/chat/read.look.avatar
 */
import { ToriIcon } from './chatBits';
import { PresenceDot, type PresenceState } from './presence';

export function Avatar({ from, size = 24, presence }: { from: ChatSender; size?: 24 | 28 | 48; presence?: PresenceState | undefined }) {
  return (
    <span className="rx-av" style={{ ['--rx-d' as string]: `${size}px` }} data-agent={from} data-size={size} data-testid="sender-icon" data-sender={from} aria-hidden>
      <span className="rx-avf" data-gen-theme="genesis" data-gen-mode="light"><span className="rx-avm">{from === 'reactor' ? <ToriIcon /> : MARKS[from]}</span></span>
      {presence && <PresenceDot state={presence} className="rx-avb" testId="avatar-badge" />}
    </span>
  );
}

/** The small circle of a person on GitHub: their picture, and their initial while it loads or when it cannot. @req FR:reactor/focus/path.details */
export function PersonAvatar({ login, size = 20 }: { login: string; size?: number }) {
  const [bad, setBad] = useState(false);
  return (
    <span className="rx-pav" style={{ width: size, height: size }} aria-hidden>
      <span>{(login[0] ?? '?').toUpperCase()}</span>
      {!bad && <img src={`https://avatars.githubusercontent.com/${encodeURIComponent(login)}?s=${size * 2}`} alt="" draggable={false} onError={() => setBad(true)} />}
    </span>
  );
}

/** The card name of a sender of a prompt: Reactor and Catalyst by name, any AI as Sent by. */
export const cardName = (from: ChatSender): string => (from === 'reactor' || from === 'catalyst' ? senderName(from) : t('chatSentBy', { name: from === 'agent' ? 'an agent' : senderName(from) }));

/** The command of a prompt that automation sent, such as `/catalyst:fix-pr`, or undefined. */
export function commandOf(text: string): string | undefined {
  const tag = /<command-name>\s*(\/[^<\s]+)/.exec(text);
  if (tag) return tag[1];
  const lead = /^\s*(\/[\w:-]+)/.exec(text);
  return lead?.[1];
}

const svg = (d: ReactNode) => <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false">{d}</svg>;
export type StepKind = 'read' | 'edit' | 'bash' | 'search' | 'web' | 'agent' | 'other';
const KIND: Record<string, StepKind> = { Read: 'read', NotebookRead: 'read', Glob: 'search', Grep: 'search', LS: 'search', Edit: 'edit', MultiEdit: 'edit', Write: 'edit', NotebookEdit: 'edit', Bash: 'bash', WebFetch: 'web', WebSearch: 'web', SendMessage: 'agent' };
const VERB: Record<StepKind, string> = { read: 'Read', edit: 'Edited', bash: 'Ran', search: 'Searched', web: 'Fetched', agent: 'Messaged agent', other: 'Used' };
/** A tool with no name is a command. */
export const kindOf = (m: ChatMessage): StepKind => (m.tool && !m.tool.name ? 'bash' : KIND[m.tool?.name ?? ''] ?? 'other');
/** The verb of a step; a tool named Read says Read, and an unknown tool says its own name. */
export const verbOf = (m: ChatMessage): string => (m.tool?.name && !KIND[m.tool.name] ? m.tool.name : VERB[kindOf(m)]);
export const ICONS: Record<StepKind, ReactNode> = {
  read: svg(<><path d="M4 1.8h5l3 3V14H4z" /><path d="M9 1.8V5h3" /></>),
  edit: svg(<path d="M10.5 2.5l3 3L5.5 13.5 2 14l.5-3.5z" />),
  bash: svg(<><rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2" /><path d="M4.8 6.4l2 1.6-2 1.6M8.6 9.8h2.4" /></>),
  search: svg(<><circle cx="7" cy="7" r="4.2" /><path d="M10.2 10.2L14 14" /></>),
  web: svg(<><circle cx="8" cy="8" r="6.2" /><path d="M1.8 8h12.4M8 1.8c2 2 2 10.4 0 12.4M8 1.8c-2 2-2 10.4 0 12.4" /></>),
  agent: svg(<path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" />),
  other: svg(<path d="M10.5 2a3.2 3.2 0 0 0-3 4.4L2.6 11.3a1.4 1.4 0 0 0 2 2l4.9-4.9A3.2 3.2 0 0 0 14 5.5l-2 2-2-.6-.6-2z" />),
};

/**
 * The one collapsed line of a group of tool calls, by kind in plain words, such as `Ran 2 commands, messaged agent 3 times`. It never shows a command.
 * @req FR:reactor/chat/read.steps.group
 * @req FR:reactor/chat/read.steps.fold
 */
export function groupLabel(ms: ChatMessage[]): string {
  const n = new Map<StepKind, number>();
  for (const m of ms) n.set(kindOf(m), (n.get(kindOf(m)) ?? 0) + 1);
  const part = (k: StepKind, c: number): string => {
    const one = c === 1;
    switch (k) {
      case 'bash': return `ran ${c} ${one ? 'command' : 'commands'}`;
      case 'read': return `read ${c} ${one ? 'file' : 'files'}`;
      case 'edit': return `edited ${c} ${one ? 'file' : 'files'}`;
      case 'search': return `searched ${one ? 'once' : `${c} times`}`;
      case 'web': return `fetched ${c} ${one ? 'page' : 'pages'}`;
      case 'agent': return `messaged agent ${one ? 'once' : `${c} times`}`;
      default: return `used ${c} ${one ? 'tool' : 'tools'}`;
    }
  };
  const text = [...n].map(([k, c]) => part(k, c)).join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The collapsed line of a group that runs, such as `Running 3 commands…`. @req FR:reactor/chat/read.steps.group */
export const runningLabel = (ms: ChatMessage[]): string => (ms.some((m) => kindOf(m) !== 'bash') ? S.chatRunningLine : ms.length === 1 ? S.chatRunningOne : t('chatRunningMany', { n: ms.length }));

/** The words of the live step, such as `Reading FocusView.tsx`; Thinking when no step runs. */
export function stepLabel(m: ChatMessage | undefined): string {
  if (!m?.tool || m.result !== undefined) return S.chatThinking;
  const x = m.tool.target?.split('/').pop() ?? '';
  const k = kindOf(m);
  // A command never shows its text outside the expanded row.
  if (k === 'bash') return S.chatRunningOne;
  if (!x) return S.chatThinking;
  return k === 'read' ? t('chatReading', { x }) : k === 'edit' ? t('chatEditing', { x }) : k === 'search' ? t('chatSearching', { x }) : t('chatWorkingStep', { x });
}

/**
 * One collapsed tool row: an icon, what it did, its target, and a chevron that opens its details in flow.
 * The tool steps of a chat, the actions of a run, and the activity of Tori all use it.
 * @req FR:reactor/chat/read.steps
 */
export function ToolRow({ icon, verb, target, failed, running, expandable, expanded, onToggle, children }: { icon: ReactNode; verb: string; target?: string | undefined; failed?: boolean | undefined; running?: boolean | undefined; expandable: boolean; expanded: boolean; onToggle: () => void; children?: ReactNode }) {
  return (
    <>
      <button type="button" className="rx-step" data-failed={failed || undefined} aria-expanded={expandable ? expanded : undefined} disabled={!expandable} onClick={onToggle}>
        <span className="rx-stepico" aria-hidden>{icon}</span>
        <span className="rx-stepverb">{verb}</span>{' '}
        <span className="rx-steptarget">{target ?? ''}</span>
        {failed && <span className="rx-stepfail">{S.chatFailed}</span>}
        {running && <span className="rx-steprun" aria-hidden />}
        {expandable ? <ChevronRight16Regular className="rx-stepchev" aria-hidden /> : null}
      </button>
      {expanded && expandable && children}
    </>
  );
}

/**
 * The Jump to latest control of every chat: it shows only when the feed is scrolled away from its bottom, solid, at the end of the line.
 * @req FR:reactor/chat/read.jump
 */
/** A key that names a repo, with the alias of Reactor for the repo, such as `acme/app#7` as `app#7`. @req FR:reactor/chat/head.alias */
export const refName = (key: string): string => key.replace(/^([^#]*)/, (r) => repoName(r));

export function JumpToLatest({ show, onClick, count = 0 }: { show: boolean; onClick: () => void; /** The messages that came while the owner read. */ count?: number }) {
  if (!show) return null;
  return <Button size="small" appearance="outline" className="rx-chatjump" icon={<ArrowDown12Regular />} onClick={onClick} data-testid="jump-latest">{count > 0 ? t('chatJumpN', { n: count }) : S.chatJump}</Button>;
}
