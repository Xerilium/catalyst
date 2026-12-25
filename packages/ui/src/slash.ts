/**
 * The commands of the composer: the ones the chat runs itself, and the ones the agent reports.
 * @req FR:reactor/chat/composer.slash.list
 */
import { MODELS } from './models';
import { S } from './strings';

export interface SlashCmd { name: string; desc: string; /** The chat runs it; the agent never sees it. */ local?: boolean }

/** The commands that act on the chat itself. An agent chat has no clear, model, or mode, since another session owns them. */
const LOCAL: { name: string; desc: () => string; own?: true }[] = [
  { name: 'clear', desc: () => S.chatSlashClear, own: true },
  { name: 'model', desc: () => S.chatSlashModel, own: true },
  { name: 'mode', desc: () => S.chatSlashMode, own: true },
  { name: 'status', desc: () => S.chatSlashStatus },
  { name: 'help', desc: () => S.chatSlashHelp },
];

/** Every command the composer offers, the local ones first. */
export function commandsOf(hostCommands: string[], agentChat: boolean): SlashCmd[] {
  const local = LOCAL.filter((c) => !(agentChat && c.own)).map((c) => ({ name: c.name, desc: c.desc(), local: true }));
  const names = new Set(local.map((c) => c.name));
  return [...local, ...hostCommands.filter((c) => !names.has(c)).map((name) => ({ name, desc: '' }))];
}

/** The commands the typed text names so far: `/` lists all, `/mo` lists `model` and `mode`; none once a space follows. */
export function slashMatches(text: string, all: SlashCmd[]): SlashCmd[] {
  if (!text.startsWith('/') || /\s/.test(text)) return [];
  const q = text.slice(1).toLowerCase();
  return all.filter((c) => c.name.toLowerCase().startsWith(q)).slice(0, 8);
}

/** A local command typed in full, with its words after it, or undefined. */
export function localCommand(text: string, all: SlashCmd[]): { name: string; arg: string } | undefined {
  const m = /^\/([\w-]+)(?:\s+(.*))?$/s.exec(text.trim());
  if (!m || !all.some((c) => c.local && c.name === m[1])) return undefined;
  return { name: m[1]!, arg: (m[2] ?? '').trim() };
}

/** The model value a word names, or undefined. */
export const modelOf = (word: string): string | undefined => MODELS.find(([v]) => v === word.toLowerCase())?.[0];
