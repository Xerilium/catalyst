/**
 * The agents of the owner: the Claude Desktop sessions that run releases and repos, with a role and a scope each.
 * Reactor reaches them only through the session tools it is given (list, events, send). It never reads the private store of Claude Desktop, never changes the permission mode of a session, and never keeps a transcript.
 * @req FR:reactor/releases/agents.list
 * @req FR:reactor/releases/agents.list.private
 * @req FR:reactor/releases/agents.private
 * @req FR:reactor/releases/engage.mode.never
 */
import { readJsonFile, writeJsonAtomic } from './atomic';

export type AgentRole = 'cos' | 'cio' | 'cto' | 'architect' | 'lead' | 'manager' | 'release-manager' | 'release';
export interface AgentScope { kind: 'collection' | 'repo' | 'release'; name: string }

/** One session as the session tools list it. */
export interface SessionInfo { id: string; title: string; folder: string; lastActivity?: string; working: boolean; /** The permission mode of the session, read only. */ mode?: string }
/** One event of a session. `held` is a message the session holds for approval; `read` is a message it took. */
export interface SessionEvent { at: string; kind: 'message' | 'held' | 'read'; from?: 'agent' | 'owner'; text?: string; level?: 'needs-you' | 'fyi' }
/** The supported session tools. Reactor reads and writes a session only through these. */
export interface SessionTools {
  /** Whether the tools reach Claude Desktop, and if not, why in plain words. Tools with no answer are available. */
  bridge?: () => { available: boolean; reason?: string };
  list(): Promise<SessionInfo[]>;
  events(id: string): Promise<SessionEvent[]>;
  send(id: string, text: string): Promise<void>;
}

/** Tools for a host with no session tools: nothing is listed and nothing is sent. */
export const noSessionTools: SessionTools = { bridge: () => ({ available: false, reason: 'Open Reactor from Claude Desktop to list its sessions.' }), list: async () => [], events: async () => [], send: async () => { throw new Error('Claude Desktop session tools are not available.'); } };

/** The role a title names, or undefined. @req FR:reactor/releases/agents.role */
export function classifyRole(title: string): AgentRole | undefined {
  const t = title.toLowerCase();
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
const EVENTS_TTL_MS = 30_000;

export interface AgentView {
  id: string; title: string; folder: string; role?: AgentRole; scopes: AgentScope[]; lastAt?: string; gone?: true;
  presence: 'working' | 'available' | 'offline'; mode?: string; unread: number; level?: 'needs-you' | 'fyi'; /** The unread messages that need the owner. */ needsYou: number;
}
export interface AgentStatus { presence: AgentView['presence']; role?: AgentRole; mode?: string; /** The latest report of the agent, one line; never saved or logged. */ status?: string; held?: { text: string }; queued: number }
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
  /** Sends the queued messages of the agents that finished their turn, and settles held messages. */
  pump(): Promise<void>;
}

export function createAgents(d: {
  file?: string; tools: SessionTools; now?: () => number;
  raise: (n: { id: string; text: string; action?: { label: string; path: string } }) => void;
  clear: (id: string) => void;
}): Agents {
  const now = d.now ?? Date.now;
  let saved: Record<string, Saved> = {};
  if (d.file) { const x = readJsonFile(d.file) as { agents?: Record<string, Saved> } | undefined; if (x?.agents && typeof x.agents === 'object') saved = x.agents; }
  const persist = () => { if (d.file) { try { writeJsonAtomic(d.file, { agents: saved }); } catch { /* the next change saves again */ } } };
  const cache = new Map<string, { at: number; events: SessionEvent[] }>();
  const queue = new Map<string, string[]>();
  const held = new Map<string, { text: string; since: string }>();
  const sentAt = new Map<string, string>();
  const iso = () => new Date(now()).toISOString();

  const eventsOf = async (id: string, fresh = false): Promise<SessionEvent[]> => {
    const c = cache.get(id);
    if (!fresh && c && now() - c.at < EVENTS_TTL_MS) return c.events;
    const events = await d.tools.events(id).catch(() => []);
    cache.set(id, { at: now(), events });
    return events;
  };
  const sessions = async (): Promise<SessionInfo[]> => d.tools.list().catch(() => []);
  const nameOf = (id: string, title: string): string => { const r = saved[id]?.role ?? classifyRole(title); return r ? LABEL[r] : title; };

  const view = async (s: SessionInfo | undefined, id: string): Promise<AgentView> => {
    const sv = saved[id] ?? {};
    const title = s?.title ?? sv.title ?? id;
    const unseen = s ? (await eventsOf(id)).filter((e) => e.kind === 'message' && e.from === 'agent' && (!sv.readAt || e.at > sv.readAt)) : [];
    const role = sv.role ?? classifyRole(title);
    const lastAt = s?.lastActivity ?? sv.lastAt;
    return {
      id, title, folder: s?.folder ?? sv.folder ?? '', ...(role ? { role } : {}), scopes: sv.scopes ?? [], ...(lastAt ? { lastAt } : {}), ...(s ? {} : { gone: true as const }),
      presence: !s ? 'offline' : s.working ? 'working' : 'available', ...(s?.mode ? { mode: s.mode } : {}), unread: unseen.length, needsYou: unseen.filter((e) => e.level === 'needs-you').length,
      ...(unseen.length ? { level: unseen.some((e) => e.level === 'needs-you') ? 'needs-you' as const : 'fyi' as const } : {}),
    };
  };

  /** Settles the held state of one agent from its events after the last send. @req FR:reactor/releases/engage.held */
  const settle = async (id: string, title: string) => {
    const since = sentAt.get(id);
    if (!since) return;
    const events = (await eventsOf(id, true)).filter((e) => e.at > since && (e.kind === 'held' || e.kind === 'read')).sort((a, b) => a.at.localeCompare(b.at));
    const last = events[events.length - 1];
    if (last?.kind === 'held') {
      if (!held.has(id)) {
        held.set(id, { text: queue.get(`${id}:last`)?.[0] ?? '', since });
        d.raise({ id: `agent-held:${id}`, text: `${nameOf(id, title)} is waiting for approval to read your message.`, action: { label: 'Open in Claude Desktop', path: `/api/agents/${id}/desktop` } });
      }
    } else if (last?.kind === 'read' && held.has(id)) {
      held.delete(id);
      d.clear(`agent-held:${id}`);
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
      const rows = [...await Promise.all(live.map((s) => view(s, s.id))), ...await Promise.all(Object.keys(saved).filter((id) => !ids.has(id)).map((id) => view(undefined, id)))];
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
      if (Array.isArray(patch.scopes)) sv.scopes = patch.scopes.filter((x) => x && SCOPE_KINDS.has(x.kind) && typeof x.name === 'string' && x.name.trim()).map((x) => ({ kind: x.kind, name: x.name.trim() }));
      persist();
      return view(s, id);
    },
    async unread() {
      const rows = await api.list();
      return { count: rows.reduce((a, r) => a + r.unread, 0), needsYou: rows.reduce((a, r) => a + r.needsYou, 0) };
    },
    async read(id) {
      if (!saved[id]) return false;
      const events = await eventsOf(id);
      saved[id]!.readAt = events.reduce((m, e) => (e.at > m ? e.at : m), iso());
      persist();
      return true;
    },
    async status(id) {
      const s = (await sessions()).find((x) => x.id === id);
      if (!s) return saved[id] ? { presence: 'offline', queued: 0 } : undefined;
      await settle(id, s.title);
      const last = [...(await eventsOf(id))].reverse().find((e) => e.kind === 'message' && e.from === 'agent' && e.text);
      const line = last?.text?.replace(/\s+/g, ' ').trim();
      const role = saved[id]?.role ?? classifyRole(s.title);
      const h = held.get(id);
      return { presence: s.working ? 'working' : 'available', ...(role ? { role } : {}), ...(s.mode ? { mode: s.mode } : {}), ...(line ? { status: line.length > 200 ? `${line.slice(0, 199)}…` : line } : {}), ...(h ? { held: { text: h.text } } : {}), queued: queue.get(id)?.length ?? 0 };
    },
    async send(id, text) {
      const body = text.trim();
      if (!body) return { state: 'empty' };
      const s = (await sessions()).find((x) => x.id === id);
      if (!s) return { state: 'gone' };
      // A message waits while the agent works, so it never cuts into a turn. @req FR:reactor/releases/engage.busy
      if (s.working) { queue.set(id, [...(queue.get(id) ?? []), body]); return { state: 'queued' }; }
      try { await d.tools.send(id, body); } catch (e) { return { state: 'failed', message: e instanceof Error ? e.message : 'The message was not sent.' }; }
      sentAt.set(id, iso());
      if (!held.has(id)) queue.set(`${id}:last`, [body]);
      await settle(id, s.title);
      return { state: 'sent' };
    },
    async pump() {
      const live = await sessions();
      for (const s of live) {
        const waiting = queue.get(s.id);
        if (waiting?.length && !s.working) {
          queue.delete(s.id);
          for (const m of waiting) await api.send(s.id, m);
        }
        if (held.has(s.id)) await settle(s.id, s.title);
      }
    },
  };
  return api;
}
