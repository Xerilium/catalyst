/**
 * Joins Tori to the driver: the snapshot the detector reads, the tools that call the actions of Reactor, the one-shot AI ask, and the `/api/tori` routes.
 * @req FR:reactor/tori/run.sweep
 * @req FR:reactor/tori/tools.set
 * @req FR:reactor/tori/run.status
 * @req FR:reactor/tori/heal.digest
 */
import { BodyError, readJsonObject } from '../http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Driver } from '../driver/driver';
import { CATALYST_REPO, fileIssue } from '../chat/issue';
import type { DetectInput } from './detect';
import { TOOL_NAMES, createTori, type Bundle, type Call, type Tori, type ToriTools, type ToolArgs } from './tori';

export interface ToriHostDeps {
  driver: Driver;
  file?: string;
  values: () => Record<string, string>;
  now?: () => number;
  /** Saves settings, to turn on Let Tori fix problems and Auto-sweep. */
  put?: (patch: Record<string, string>) => void;
  /** Creates an issue; the host reaches GitHub, a test mocks it. */
  createIssue: (repo: string, title: string, body: string) => Promise<{ url: string }>;
  /** One AI turn with no tools: the prompt in, the text out. */
  complete: (prompt: string, model: string) => Promise<string>;
  /** The actions that need GitHub or a session; a missing one answers that it is not available. */
  actions?: Partial<Record<'rebase' | 're-request-review' | 'nudge-session' | 'refresh', (args: ToolArgs) => Promise<{ ok: boolean; message: string }>>>;
  log: (event: string, fields: Record<string, unknown>) => void;
  notify: (n: { fingerprint: string; text: string; key?: string; tried?: string }) => void;
}


/** The detector input from the driver. */
export function snapshotOf(driver: Driver, now: number): DetectInput {
  const v = driver.view();
  const q = v.queue;
  const items = (q?.items ?? []).map((i) => ({ key: i.key, state: i.state, ...(i.sub ? { sub: i.sub } : {}), ...(i.why ? { why: i.why } : {}) }));
  const runs = driver.runs().filter((r) => !r.endedAt).map((r) => ({ id: r.id, key: r.key ?? r.id, startedAt: r.startedAt, status: 'running' }));
  const running = q?.counts.running ?? runs.length;
  const worklist = q?.counts.worklist ?? 0;
  const free = Math.max(0, (v.flyout?.sessions?.limit ?? 3) - running);
  return { now, items, runs, running, worklist, freeSlots: free, autoOn: driver.autoOn(), ...(v.hold ? { hold: v.reason ?? 'Runs are held.' } : {}) };
}

const PROMPT = (b: Bundle) => [
  'You are Tori, the supervisor of Reactor. Pick the smallest action that unsticks each problem.',
  `Tools: ${TOOL_NAMES.filter((t) => t !== 'file-issue').join(', ')}. Never merge, label, or ask for a permission.`,
  b.exclude.length ? `Already tried, pick another: ${b.exclude.join(', ')}.` : '',
  'Problems:', ...b.findings.map((f) => `- ${f.fingerprint} (${f.severity}): ${f.evidence.join(' ')}`),
  'Answer with only a JSON array of {"tool","args":{"key"},"why"}.',
].filter(Boolean).join('\n');

/** Reads the calls from the text of an answer; anything else gives none. */
export function callsOf(text: string): Call[] {
  const m = /\[[\s\S]*\]/.exec(text);
  if (!m) return [];
  try { const a = JSON.parse(m[0]) as unknown; return Array.isArray(a) ? a.filter((c): c is Call => !!c && typeof (c as Call).tool === 'string').slice(0, 5) : []; } catch { return []; }
}

export function createToriHost(d: ToriHostDeps): { tori: Tori; routes: { handle(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> }; stop(): void } {
  const now = d.now ?? Date.now;
  const na = async () => ({ ok: false, message: 'Not available now.' });
  const key = (a: ToolArgs) => a.key ?? '';
  const tools = {
    'run-now': async () => { const ok = await d.driver.sweepNow(); return { ok, message: ok ? 'Started a sweep.' : 'A sweep is already running.' }; },
    unpark: async (a) => { d.driver.clearWait(key(a)); d.driver.poke(); return { ok: true, message: 'Cleared the wait.' }; },
    requeue: async (a) => { d.driver.release(key(a)); d.driver.clearWait(key(a)); d.driver.poke(); return { ok: true, message: 'Put it back in the queue.' }; },
    rebase: d.actions?.rebase ?? na,
    're-request-review': d.actions?.['re-request-review'] ?? na,
    'nudge-session': d.actions?.['nudge-session'] ?? na,
    'stop-session': async (a) => { const r = d.driver.runs().find((x) => x.id === a.id || x.key === a.key); if (!r) return { ok: false, message: 'No such run.' }; d.driver.cancel(r.id, { save: true }); return { ok: true, message: 'Asked the run to save and stop.' }; },
    refresh: d.actions?.refresh ?? (async () => { d.driver.poke(); return { ok: true, message: 'Read the board again.' }; }),
    'pause-sweep': async () => { d.driver.pause(); return { ok: true, message: 'Paused the sweep.' }; },
    'resume-sweep': async () => { d.driver.resume(); return { ok: true, message: 'Resumed the sweep.' }; },
    'file-issue': async (a) => fileIssue({ create: (_r, t, b) => d.createIssue(a.repo === 'catalyst' ? CATALYST_REPO : CATALYST_REPO, t, b) }, a.title ?? '', a.body ?? ''),
  } as ToriTools;
  const tori = createTori({
    ...(d.file ? { file: d.file } : {}), now, values: d.values,
    active: () => true,
    enable: () => d.put?.({ 'tori.fix': 'true' }),
    startAuto: () => d.put?.({ 'queue.agent.auto': 'true' }),
    snapshot: () => snapshotOf(d.driver, now()),
    ask: async (b) => callsOf(await d.complete(PROMPT(b), b.model)),
    tools, notify: d.notify, log: d.log,
  });
  // Tori checks on each pass of the sweep, never on a timer of her own. @req FR:reactor/tori/run.sweep
  d.driver.onPass(() => tori.tick().catch((e) => d.log('driver.failure', { error: e instanceof Error ? e.message : String(e) })));
  const send = (res: ServerResponse, status: number, body: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
  const routes = {
    async handle(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
      if (!path.startsWith('/api/tori/')) return false;
      const method = req.method ?? 'GET';
      if (method !== 'GET' && method !== 'POST') { send(res, 405, { message: 'Use GET or POST.' }); return true; }
      if (path === '/api/tori/read' && method === 'POST') { tori.read(); send(res, 200, tori.status()); return true; }
      if (path === '/api/tori/status' && method === 'GET') { send(res, 200, tori.status()); return true; }
      if (path === '/api/tori/activity' && method === 'GET') { send(res, 200, { activity: tori.activity() }); return true; }
      if (path === '/api/tori/healing' && method === 'GET') { send(res, 200, { healing: tori.healing(), drafts: tori.drafts() }); return true; }
      // The Settings switch Let Tori fix problems. @req FR:reactor/tori/run.fix
      if (path === '/api/tori/fix' && method === 'POST') {
        const on = (await readJsonObject(req)).on;
        if (typeof on !== 'boolean') { send(res, 400, { message: 'Send on as true or false.' }); return true; }
        try { d.put?.({ 'tori.fix': on ? 'true' : 'false' }); } catch (e) { send(res, 409, { message: e instanceof Error ? e.message : 'Could not save that.' }); return true; }
        send(res, 200, tori.status()); return true;
      }
      if ((path === '/api/tori/offer' || path === '/api/tori/start-auto') && method === 'POST') {
        const b = path === '/api/tori/start-auto' ? {} : await readJsonObject(req);
        if (path === '/api/tori/start-auto') { tori.startAuto(); send(res, 200, { ok: true }); return true; }
        const a = String(b.answer ?? '');
        if (a !== 'on' && a !== 'not-now') { send(res, 400, { message: 'Answer on or not-now.' }); return true; }
        tori.answerOffer(a); send(res, 200, { ok: true }); return true;
      }
      // A PR agent asks Tori for help; it shows in her chat as an FYI. @req FR:reactor/tori/help
      if (path === '/api/tori/help' && method === 'POST') {
        const b = await readJsonObject(req);
        const r = tori.help({ pr: String(b.pr ?? ''), need: String(b.need ?? ''), why: String(b.why ?? '') });
        send(res, r.ok ? 200 : 400, r); return true;
      }
      if (path === '/api/tori/issue' && method === 'POST') {
        const id = String((await readJsonObject(req)).id ?? '');
        const ok = await tori.confirmDraft(id);
        send(res, ok ? 200 : 404, ok ? { ok } : { message: 'No such draft, or it is filed.' }); return true;
      }
      send(res, 404, { message: 'Not found.' }); return true;
    },
  };
  // A save that fails answers a plain sentence; it never ends the host.
  const inner = routes.handle.bind(routes);
  routes.handle = async (req, res, path) => { try { return await inner(req, res, path); } catch (e) { if (e instanceof BodyError) throw e; if (!res.headersSent) send(res, 409, { message: e instanceof Error ? e.message : 'Could not save that.' }); return true; } };
  return { tori, routes, stop: () => { d.driver.onPass(() => undefined); } };
}
