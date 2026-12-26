/**
 * The commands of the composer: the ones the chat runs itself, and the ones the agent reports.
 * @req FR:reactor/chat/composer.slash.list
 * @req FR:reactor/chat/composer.slash.catalyst
 * @req FR:reactor/chat/tori.context.slash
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

const CATALYST = 'catalyst:';

/** Every command the composer offers: the Catalyst skills of the session first, then the local ones, then the rest. */
export function commandsOf(hostCommands: string[], agentChat: boolean, tori = false): SlashCmd[] {
  // /tori opens Tori with this PR as her context; it leads the commands of Reactor. @req FR:reactor/chat/tori.context.slash
  const local = [...(tori ? [{ name: 'tori', desc: S.chatSlashTori, local: true }] : []), ...LOCAL.filter((c) => !(agentChat && c.own)).map((c) => ({ name: c.name, desc: c.desc(), local: true }))];
  const names = new Set(local.map((c) => c.name));
  const rest = hostCommands.filter((c) => !names.has(c)).map((name) => ({ name, desc: '' }));
  return [...rest.filter((c) => c.name.startsWith(CATALYST)), ...local, ...rest.filter((c) => !c.name.startsWith(CATALYST))];
}

/** The commands the typed text names so far: `/` lists all, `/mo` lists `model` and `mode`; none once a space follows. */
export function slashMatches(text: string, all: SlashCmd[]): SlashCmd[] {
  if (!text.startsWith('/') || /\s/.test(text)) return [];
  const q = text.slice(1).toLowerCase();
  // A skill also matches by its short name, so `/fix` finds `catalyst:fix`.
  const hit = (n: string) => n.startsWith(q) || (n.includes(':') && n.slice(n.indexOf(':') + 1).startsWith(q));
  return all.filter((c) => hit(c.name.toLowerCase())).slice(0, 8);
}

/** A local command typed in full, with its words after it, or undefined. */
export function localCommand(text: string, all: SlashCmd[]): { name: string; arg: string } | undefined {
  const m = /^\/([\w-]+)(?:\s+(.*))?$/s.exec(text.trim());
  if (!m || !all.some((c) => c.local && c.name === m[1])) return undefined;
  return { name: m[1]!, arg: (m[2] ?? '').trim() };
}

/** The model value a word names, or undefined. */
export const modelOf = (word: string): string | undefined => MODELS.find(([v]) => v === word.toLowerCase())?.[0];
