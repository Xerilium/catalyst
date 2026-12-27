/**
 * The agents of the owner: the Claude Desktop sessions that run releases and repos, with a role and a scope each.
 * Reactor reaches them only through the session tools it is given (list, events, send). It never reads the private store of Claude Desktop, never changes the permission mode of a session, and never keeps a transcript.
 * The list call alone gives the presence, the unread state, and a message held for approval, so no transcript is read for them.
 * @req FR:reactor/releases/agents.list
 * @req FR:reactor/releases/agents.list.private
 * @req FR:reactor/releases/agents.private
 * @req FR:reactor/releases/engage.mode.never
 */
import { readJsonFile, writeJsonAtomic } from './atomic';
import { EVENTS_TTL_MS } from './limits';

export type AgentRole = 'cos' | 'cio' | 'cto' | 'architect' | 'lead' | 'manager' | 'release-manager' | 'release';
export interface AgentScope { kind: 'collection' | 'repo' | 'release'; name: string; /** Found from the folder of the session, not set by the owner. */ auto?: true }

/** One session as the session tools list it. */
export interface SessionInfo {
  id: string; title: string; folder: string; lastActivity?: string; working: boolean;
  /** The permission mode, which the tools report only for a session Reactor started; never guessed. */ mode?: string;
  /** The state Claude Desktop shows. `needs_input` is an approval or a question that waits for the owner. */ state?: 'needs_input' | 'failed' | 'working' | 'unread' | 'idle';
  /** False for a session that is not running. */ live?: boolean;
  /** The deep link that opens the session in Claude Desktop. */ link?: string;
  cwd?: string; prNumber?: number; group?: string;
}
/** One event of a session; read only for the latest report of an agent. */
export interface SessionEvent { at: string; kind: 'message' | 'held' | 'read'; from?: 'agent' | 'owner'; text?: string; level?: 'needs-you' | 'fyi' }
/** The supported session tools. Reactor reads and writes a session only through these. */
export interface SessionTools {
  /** Whether the tools reach Claude Desktop, and if not, why in plain words. Tools with no answer are available. */
  bridge?: () => { available: boolean; reason?: string };
  /** The sessions; `fresh` skips any cache. */
  list(o?: { fresh?: boolean }): Promise<SessionInfo[]>;
  events(id: string): Promise<SessionEvent[]>;
  send(id: string, text: string): Promise<void>;
}

/** Tools for a host with no session tools: nothing is listed and nothing is sent. */
export const noSessionTools: SessionTools = { bridge: () => ({ available: false, reason: 'Open Reactor from Claude Desktop to list its sessions.' }), list: async () => [], events: async () => [], send: async () => { throw new Error('Claude Desktop session tools are not available.'); } };

/** The role a title names, or else the group of the session. @req FR:reactor/releases/agents.role */
export function classifyRole(title: string, group?: string): AgentRole | undefined {
  return roleOf(title.toLowerCase()) ?? (group ? roleOf(group.toLowerCase()) : undefined);
}
function roleOf(t: string): AgentRole | undefined {
  if (/chief of staff|\bcos\b/.test(t)) return 'cos';
  if (/\bcio\b/.test(t)) return 'cio';
  if (/\bcto\b/.test(t)) return 'cto';
  if (/architect/.test(t)) return 'architect';
  if (/release[\s-]manager/.test(t)) return 'release-manager';
  if (/\blead\b/.test(t)) return 'lead';
  if (/manager/.test(t)) return 'manager';
  if (/\bv\d+(\.\d+)*\b|🧰/.test(t)) return 'release';
  return undefined;
}

const LABEL: Record<AgentRole, string> = { cos: 'Chief of Staff', cio: 'CIO', cto: 'CTO', architect: 'Architect', lead: 'Lead', manager: 'Manager', 'release-manager': 'Release manager', release: 'Release agent' };
const ROLES = new Set<string>(Object.keys(LABEL));
const SCOPE_KINDS = new Set(['collection', 'repo', 'release']);
/** The only link Reactor opens: a session of Claude Desktop. */
const DESKTOP_LINK = 'claude://claude.ai/epitaxy/local_';

export interface AgentView {
  id: string; title: string; folder: string; role?: AgentRole; scopes: AgentScope[]; lastAt?: string; gone?: true;
  presence: 'working' | 'available' | 'offline'; /** An approval or a question waits for the owner in the session. */ needsInput?: true;
  /** `unknown` for a session Reactor did not start, as the tools do not say. */ mode?: string; prNumber?: number; unread: number; level?: 'needs-you' | 'fyi'; /** The unread messages that need the owner. */ needsYou: number;
}
export interface AgentStatus { presence: AgentView['presence']; needsInput?: true; role?: AgentRole; mode?: string; /** The latest report of the agent, one line; never saved or logged. */ status?: string; held?: { text: string }; queued: number }
export type SendResult = { state: 'sent' | 'queued' | 'gone' | 'empty' } | { state: 'failed'; message: string };

interface Saved { role?: AgentRole; scopes?: AgentScope[]; title?: string; folder?: string; lastAt?: string; readAt?: string }
export interface Agents {
  /** Whether the session tools are reachable, and why not. */
  bridge(): { available: boolean; reason?: string };
  list(scope?: string): Promise<AgentView[]>;
  update(id: string, patch: { role?: AgentRole; scopes?: AgentScope[] }): Promise<AgentView | undefined>;
  unread(): Promise<{ count: number; needsYou: number }>;
  read(id: string): Promise<boolean>;
  status(id: string): Promise<AgentStatus | undefined>;
  send(id: string, text: string): Promise<SendResult>;
  /** Takes the message at a place out of the queue of an agent, so it never sends. @req FR:reactor/chat/queue.cancel */
  cancel(id: string, index: number): boolean;
  /** Opens the session in Claude Desktop by its deep link. */
  openDesktop(id: string): Promise<{ ok: boolean; message?: string }>;
  /** Sends the queued messages of the agents that finished their turn, and settles held messages. */
  pump(): Promise<void>;
}

export function createAgents(d: {
  file?: string; tools: SessionTools; now?: () => number;
  raise: (n: { id: string; text: string; action?: { label: string; path: string } }) => void;
  clear: (id: string) => void;
  /** The repo of a folder, from its clone, or undefined. */ repoOf?: (cwd: string) => string | undefined;
  /** Opens a link in Claude Desktop. */ open?: (link: string) => Promise<boolean>;
}): Agents {
  const now = d.now ?? Date.now;
  let saved: Record<string, Saved> = {};
  if (d.file) { const x = readJsonFile(d.file) as { agents?: Record<string, Saved> } | undefined; if (x?.agents && typeof x.agents === 'object') saved = x.agents; }
  const persist = () => { if (d.file) { try { writeJsonAtomic(d.file, { agents: saved }); } catch { /* the next change saves again */ } } };
  const cache = new Map<string, { at: number; events: SessionEvent[] }>();
  const queue = new Map<string, string[]>();
  const held = new Map<string, { text: string; since: string }>();
  const lastSent = new Map<string, string>();
  const sentAt = new Set<string>();
  const iso = () => new Date(now()).toISOString();

  const eventsOf = async (id: string): Promise<SessionEvent[]> => {
    const c = cache.get(id);
    if (c && now() - c.at < EVENTS_TTL_MS) return c.events;
    const events = await d.tools.events(id).catch(() => []);
    cache.set(id, { at: now(), events });
    return events;
  };
  const sessions = async (fresh = false): Promise<SessionInfo[]> => d.tools.list(fresh ? { fresh } : undefined).catch(() => []);
  const nameOf = (id: string, title: string): string => { const r = saved[id]?.role ?? classifyRole(title); return r ? LABEL[r] : title; };
  // @req FR:reactor/releases/agents.presence
  const presenceOf = (s: SessionInfo | undefined): AgentView['presence'] => (!s || s.live === false ? 'offline' : s.working || s.state === 'working' ? 'working' : 'available');

  /** The view of one session. A session needing input is a message that needs the owner; an unread one is for information. */
  const view = (s: SessionInfo | undefined, id: string): AgentView => {
    const sv = saved[id] ?? {};
    const title = s?.title ?? sv.title ?? id;
    const lastAt = s?.lastActivity ?? sv.lastAt;
    const unseen = !!s && (s.state === 'unread' || s.state === 'needs_input') && (!sv.readAt || !lastAt || lastAt > sv.readAt);
    const role = sv.role ?? classifyRole(title, s?.group);
    const repo = s?.cwd ? d.repoOf?.(s.cwd) : undefined;
    const scopes: AgentScope[] = [...(sv.scopes ?? [])];
    if (repo && !scopes.some((x) => x.kind === 'repo' && x.name.toLowerCase() === repo.toLowerCase())) scopes.push({ kind: 'repo', name: repo, auto: true });
    return {
      id, title, folder: s?.folder ?? sv.folder ?? '', ...(role ? { role } : {}), scopes, ...(lastAt ? { lastAt } : {}), ...(s ? {} : { gone: true as const }),
      presence: presenceOf(s), ...(s?.state === 'needs_input' && s.live !== false ? { needsInput: true as const } : {}), ...(s ? { mode: s.mode ?? 'unknown' } : {}), ...(s?.prNumber !== undefined ? { prNumber: s.prNumber } : {}),
      unread: unseen ? 1 : 0, needsYou: unseen && s!.state === 'needs_input' ? 1 : 0, ...(unseen ? { level: s!.state === 'needs_input' ? 'needs-you' as const : 'fyi' as const } : {}),
    };
  };

  /** Settles the held state of one agent after a send: the session needs input while the message waits. No transcript is read. @req FR:reactor/releases/engage.held */
  const settle = (s: SessionInfo) => {
    if (!sentAt.has(s.id)) return;
    if (s.state === 'needs_input') {
      if (!held.has(s.id)) {
        held.set(s.id, { text: lastSent.get(s.id) ?? '', since: iso() });
        d.raise({ id: `agent-held:${s.id}`, text: `${nameOf(s.id, s.title)} is waiting for approval to read your message.`, action: { label: 'Open in Claude Desktop', path: `/api/agents/${s.id}/desktop` } });
      }
    } else if (held.has(s.id)) {
      held.delete(s.id);
      d.clear(`agent-held:${s.id}`);
    }
  };

  const api: Agents = {
    bridge: () => d.tools.bridge?.() ?? { available: true },
    async list(scope) {
      const live = await sessions();
      const ids = new Set(live.map((s) => s.id));
      let dirty = false;
      for (const s of live) {
        const sv = saved[s.id] ?? (saved[s.id] = {});
        if (sv.title !== s.title || sv.folder !== s.folder || sv.lastAt !== s.lastActivity) { sv.title = s.title; sv.folder = s.folder; if (s.lastActivity) sv.lastAt = s.lastActivity; dirty = true; }
      }
      if (dirty) persist();
      const rows = [...live.map((s) => view(s, s.id)), ...Object.keys(saved).filter((id) => !ids.has(id)).map((id) => view(undefined, id))];
      if (!scope) return rows;
      const want = scope.toLowerCase();
      return rows.filter((a) => a.scopes.some((x) => x.name.toLowerCase() === want));
    },
    async update(id, patch) {
      const live = await sessions();
      const s = live.find((x) => x.id === id);
      if (!s && !saved[id]) return undefined;
      const sv = saved[id] ?? (saved[id] = {});
      if (patch.role !== undefined && ROLES.has(patch.role)) sv.role = patch.role;
      if (Array.isArray(patch.scopes)) sv.scopes = patch.scopes.filter((x) => x && SCOPE_KINDS.has(x.kind) && typeof x.name === 'string' && x.name.trim() && !x.auto).map((x) => ({ kind: x.kind, name: x.name.trim() }));
      persist();
      return view(s, id);
    },
    async unread() {
      const rows = await api.list();
      return { count: rows.reduce((a, r) => a + r.unread, 0), needsYou: rows.reduce((a, r) => a + r.needsYou, 0) };
    },
    async read(id) {
      if (!saved[id]) return false;
      saved[id]!.readAt = iso();
      persist();
      return true;
    },
    async status(id) {
      const s = (await sessions()).find((x) => x.id === id);
      if (!s) return saved[id] ? { presence: 'offline', queued: 0 } : undefined;
      settle(s);
      // One transcript read, only here, only for the latest report; it is never kept. @req FR:reactor/releases/engage.status
      const last = [...(await eventsOf(id))].reverse().find((e) => e.kind === 'message' && e.from === 'agent' && e.text);
      const line = last?.text?.replace(/\s+/g, ' ').trim();
      const role = saved[id]?.role ?? classifyRole(s.title, s.group);
      const h = held.get(id);
      return { presence: presenceOf(s), ...(s.state === 'needs_input' ? { needsInput: true as const } : {}), ...(role ? { role } : {}), mode: s.mode ?? 'unknown', ...(line ? { status: line.length > 200 ? `${line.slice(0, 199)}…` : line } : {}), ...(h ? { held: { text: h.text } } : {}), queued: queue.get(id)?.length ?? 0 };
    },
    async send(id, text) {
      const body = text.trim();
      if (!body) return { state: 'empty' };
      const s = (await sessions()).find((x) => x.id === id);
      if (!s) return { state: 'gone' };
      // A message waits while the agent works, so it never cuts into a turn. @req FR:reactor/releases/engage.busy
      if (s.working || s.state === 'working') { queue.set(id, [...(queue.get(id) ?? []), body]); return { state: 'queued' }; }
      try { await d.tools.send(id, body); } catch (e) { return { state: 'failed', message: e instanceof Error ? e.message : 'The message was not sent.' }; }
      sentAt.add(id);
      if (!held.has(id)) lastSent.set(id, body);
      const after = (await sessions(true)).find((x) => x.id === id);
      if (after) settle(after);
      return { state: 'sent' };
    },
    cancel(id, index) {
      const q = queue.get(id);
      if (!q || index < 0 || index >= q.length) return false;
      q.splice(index, 1);
      if (!q.length) queue.delete(id);
      return true;
    },
    async openDesktop(id) {
      const s = (await sessions()).find((x) => x.id === id);
      if (!s?.link) return { ok: false, message: 'This session has no link to open in Claude Desktop.' };
      if (!s.link.startsWith(DESKTOP_LINK)) return { ok: false, message: 'Reactor opens only a Claude Desktop session link.' };
      if (!d.open) return { ok: false, message: 'Open this session in Claude Desktop yourself. Reactor cannot open it here.' };
      return (await d.open(s.link).catch(() => false)) ? { ok: true } : { ok: false, message: 'Claude Desktop did not open.' };
    },
    async pump() {
      // A call only when a message waits or is held. A quiet host costs nothing.
      if (!queue.size && !held.size) return;
      const live = await sessions(true);
      for (const s of live) {
        const waiting = queue.get(s.id);
        if (waiting?.length && !s.working && s.state !== 'working') {
          queue.delete(s.id);
          for (const m of waiting) await api.send(s.id, m);
        }
        if (held.has(s.id)) settle(s);
      }
    },
  };
  return api;
}
