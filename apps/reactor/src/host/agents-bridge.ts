/**
 * The session tools of Reactor, through Claude Desktop.
 * A plain `claude -p` has no session tools; one that Claude Desktop started carries the variables that give them. So the bridge works when Reactor was started from a Desktop session, and says so plainly when it was not.
 * Each call is one short headless run that may use only the four session tools. A transcript is parsed in memory and never logged or saved.
 * @req FR:reactor/releases/agents.list
 * @req FR:reactor/releases/agents.list.private
 * @req FR:reactor/releases/engage.direct
 */
import { basename } from 'node:path';
import type { SessionEvent, SessionInfo, SessionTools } from './agents';

type Exec = (cmd: string, args: string[], o: { env: NodeJS.ProcessEnv; timeout: number }) => Promise<{ code: number; out: string }>;

// @req FR:reactor/releases/agents.bridge
const TOOLS = ['list_sessions', 'get_session', 'list_events', 'send_message'].map((t) => `mcp__ccd_session_mgmt__${t}`);
const LIST_TTL_MS = 60_000;
const CALL_TIMEOUT_MS = 90_000;
const MAX_CALLS_PER_HOUR = 120;
const BREAKER_FAILS = 3;
const BREAKER_MS = 10 * 60_000;
const KEEP = new Set(['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'TERM', 'SystemRoot', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ComSpec']);
const PREFIX = /^(CLAUDE_CODE_|CLAUDE_AGENT_SDK_)/;
// @req FR:reactor/releases/agents.bridge.setting
const OFF = 'The Desktop bridge is off in Settings.';
/** A headless run has no Desktop session tools: Claude Desktop gives them only to the session it started, in its own process. @req FR:reactor/releases/agents.bridge.unavailable */
const UNREACHABLE = 'Claude Desktop session tools are not reachable from Reactor.';
/** The fewest minutes between two probes of an unavailable bridge, even when the owner asks. */
const REPROBE_MS = 10 * 60_000;
class Unavailable extends Error {}
const NOT_DESKTOP = 'Open Reactor from Claude Desktop to list its sessions.';

/** True when the environment is one Claude Desktop gave a session. No AI call. */
// @req FR:reactor/releases/agents.bridge.state
export const desktopAvailable = (env: NodeJS.ProcessEnv): boolean => !!(env.CLAUDE_CODE_HOST_SESSION_ID || env.CLAUDE_CODE_CHILD_SESSION);

/** The environment of a bridge call: the Claude Code variables and the basics, and never a GitHub, registry or Anthropic key. */
export function bridgeEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && (KEEP.has(k) || PREFIX.test(k))) out[k] = v;
  return out;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});

/** The JSON the headless run answered, strictly: an error flag, a missing result, or text that is not JSON is a failure. */
function parseAnswer(out: string): unknown {
  let outer: Record<string, unknown>;
  try { outer = rec(JSON.parse(out)); } catch { throw new Error('The Desktop bridge answered text that is not JSON.'); }
  const result = outer.result;
  if (outer.is_error === true || typeof result !== 'string') throw new Error('The Desktop bridge answered with an error.');
  const text = result.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  if (/^NOT AVAILABLE/i.test(text)) throw new Unavailable(UNREACHABLE);
  try { return JSON.parse(text); } catch { throw new Error('The Desktop bridge answered text that is not JSON.'); }
}

const STATES = new Set(['needs_input', 'failed', 'working', 'unread', 'idle']);
/** A row of list_sessions. `permissionMode` is there only for a session Reactor started, so a missing one stays missing. */
function sessionOf(x: unknown): SessionInfo | undefined {
  const r = rec(x);
  const id = str(r.sessionId) ?? str(r.session_id) ?? str(r.id);
  if (!id || r.isArchived === true) return undefined;
  const cwd = str(r.cwd);
  const at = str(r.lastActivityAt) ?? str(r.last_activity);
  const mode = str(r.permissionMode);
  const state = str(r.state);
  const group = str(rec(r.group).name);
  const link = str(r.link);
  return {
    id, title: str(r.title) ?? str(r.label) ?? str(r.name) ?? id, folder: cwd ? basename(cwd) : '', ...(at ? { lastActivity: at } : {}),
    working: r.isRunning === true || state === 'working', ...(mode ? { mode } : {}), ...(state && STATES.has(state) ? { state: state as NonNullable<SessionInfo['state']> } : {}),
    ...(typeof r.live === 'boolean' ? { live: r.live } : {}), ...(link ? { link } : {}), ...(cwd ? { cwd } : {}), ...(typeof r.prNumber === 'number' ? { prNumber: r.prNumber } : {}), ...(group ? { group } : {}),
  };
}
function eventOf(x: unknown): SessionEvent | undefined {
  const r = rec(x);
  const at = str(r.timestamp) ?? str(r.at) ?? str(r.created_at);
  if (!at) return undefined;
  const kind = (str(r.type) ?? str(r.kind) ?? '').toLowerCase();
  const role = (str(r.role) ?? str(r.from) ?? '').toLowerCase();
  const text = str(r.text) ?? str(r.content) ?? str(r.message);
  if (/permission|approval|held|pending/.test(kind)) return { at, kind: 'held', ...(text ? { text } : {}) };
  if (/deliver|consum|read/.test(kind)) return { at, kind: 'read' };
  if (role === 'assistant' || role === 'agent') return { at, kind: 'message', from: 'agent', ...(text ? { text } : {}), ...(r.level === 'needs-you' ? { level: 'needs-you' as const } : {}) };
  if (role === 'user' || role === 'owner') return { at, kind: 'message', from: 'owner', ...(text ? { text } : {}) };
  return undefined;
}

export function createDesktopBridge(d: { env: NodeJS.ProcessEnv; exec: Exec; now?: () => number; values: () => Record<string, string>; /** Each call is one line of the log: the tool, the time, the outcome, and the reason; never the prompt or an id. */ log?: (event: string, fields: Record<string, unknown>) => void }): SessionTools & { bridge(): { available: boolean; reason?: string } } {
  const now = d.now ?? Date.now;
  let fails = 0;
  let openUntil = 0;
  /** What the last failure was, so the pause says it. */
  let lastFail = '';
  /** Set when the headless run answered that the tools do not exist; it stays until the app restarts or the owner asks again after 10 min. @req FR:reactor/releases/agents.bridge.unavailable */
  let unavailableAt: number | undefined;
  let calls: number[] = [];
  let cached: { at: number; list: SessionInfo[] } | undefined;
  const off = () => /^(false|off|no|0)$/i.test((d.values()['agents.desktopBridge'] ?? '').trim());
  const bridge = (): { available: boolean; reason?: string } => {
    if (off()) return { available: false, reason: OFF };
    if (!desktopAvailable(d.env)) return { available: false, reason: NOT_DESKTOP };
    if (unavailableAt !== undefined) return { available: false, reason: UNREACHABLE };
    if (now() < openUntil) return { available: false, reason: `The Desktop bridge is paused: ${lastFail || 'its last calls failed'}. It tries again in ${Math.max(1, Math.ceil((openUntil - now()) / 60_000))} min.` };
    return { available: true };
  };
  /** One headless run: one tool, one answer. Counts toward the hourly cap and the breaker. */
  const run = async (tool: string, args: Record<string, unknown>): Promise<unknown> => {
    const b = bridge();
    if (!b.available) throw new Error(b.reason);
    calls = calls.filter((t) => now() - t < 3_600_000);
    if (calls.length >= MAX_CALLS_PER_HOUR) throw new Error(`The Desktop bridge hit its limit of ${MAX_CALLS_PER_HOUR} calls an hour.`);
    calls.push(now());
    const model = d.values()['queue.briefModel']?.trim() || 'haiku';
    const prompt = `Call the tool mcp__ccd_session_mgmt__${tool} with exactly these arguments: ${JSON.stringify(args)}. Return only its raw JSON result, nothing else. If the tool does not exist, answer exactly: NOT AVAILABLE.`;
    const t0 = now();
    const done = (outcome: string, reason?: string) => d.log?.('bridge.call', { tool, ms: now() - t0, outcome, ...(reason ? { reason } : {}) });
    try {
      const r = await d.exec('claude', ['-p', prompt, '--model', model, '--max-turns', '3', '--output-format', 'json', '--allowedTools', TOOLS.join(',')], { env: bridgeEnv(d.env), timeout: CALL_TIMEOUT_MS });
      if (r.code !== 0) throw new Error(now() - t0 >= CALL_TIMEOUT_MS - 1000 ? `timed out after ${Math.round(CALL_TIMEOUT_MS / 1000)} s` : `exited with code ${r.code}`);
      const x = parseAnswer(r.out);
      fails = 0;
      done('ok');
      return x;
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      // No tools in the headless run is a standing fact, not a failure: no breaker, and no probe again by itself.
      if (e instanceof Unavailable) { unavailableAt = now(); done('unavailable', why); throw e; }
      done('failed', why);
      lastFail = /^(timed out|exited)/.test(why) ? `the last call ${why}` : why.replace(/\.$/, '').replace(/^The Desktop bridge /, 'the last call ');
      if (++fails >= BREAKER_FAILS) { openUntil = now() + BREAKER_MS; fails = 0; }
      throw e;
    }
  };
  return {
    bridge,
    async list(o) {
      // The owner's refresh may probe an unavailable bridge again, but never twice in 10 minutes.
      if (unavailableAt !== undefined && o?.fresh && now() - unavailableAt >= REPROBE_MS) unavailableAt = undefined;
      if (!o?.fresh && cached && now() - cached.at < LIST_TTL_MS) return cached.list;
      const x = await run('list_sessions', {});
      const items = Array.isArray(x) ? x : Array.isArray(rec(x).sessions) ? rec(x).sessions as unknown[] : [];
      const list = items.map(sessionOf).filter((s): s is SessionInfo => !!s);
      cached = { at: now(), list };
      return list;
    },
    async events(id) {
      const x = await run('list_events', { session_id: id });
      const items = Array.isArray(x) ? x : Array.isArray(rec(x).events) ? rec(x).events as unknown[] : [];
      return items.map(eventOf).filter((e): e is SessionEvent => !!e);
    },
    async send(id, text) {
      const x = rec(await run('send_message', { session_id: id, message: text }));
      if (x.ok === false || x.error) throw new Error('The message was not sent.');
    },
  };
}
