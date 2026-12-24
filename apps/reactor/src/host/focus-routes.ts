/**
 * The Focus routes under `/api/focus`: the page publishes what Focus shows, and an agent reads it and sends commands back.
 * The state sits in memory only.
 * @req FR:reactor/focus/agent.read
 * @req FR:reactor/focus/agent.act
 * @req FR:reactor/focus/agent.private
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

/** The commands of the page, none of which merges a PR. @req FR:reactor/focus/agent.act.kinds @req FR:reactor/focus/agent.act.nomerge */
export const FOCUS_COMMANDS = ['run', 'skip', 'later', 'next', 'prev', 'undo', 'pin', 'answer', 'exit'] as const;
export type FocusCommandType = (typeof FOCUS_COMMANDS)[number];
export interface FocusCommand { id: number; type: FocusCommandType; action?: string; option?: number; button?: string }

const MAX_PENDING = 50;
let snapshot: Record<string, unknown> | undefined;
let pending: FocusCommand[] = [];
let seq = 0;
/** The pages that listen on the event stream. */
const listeners = new Set<(c: FocusCommand) => void>();

/** Clears the state, for a test. */
export function resetFocus(): void { snapshot = undefined; pending = []; seq = 0; listeners.clear(); }

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};
const read = (req: IncomingMessage): Promise<unknown> => new Promise((ok) => {
  let s = '';
  req.on('data', (c: Buffer) => { s += c.toString('utf8'); if (s.length > 200_000) req.destroy(); });
  req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch { ok(undefined); } });
  req.on('error', () => ok(undefined));
});
const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

/** Answers a `/api/focus` request; false for any other path. The caller checks the origin first. */
export async function handleFocus(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  if (path !== '/api/focus' && !path.startsWith('/api/focus/')) return false;
  const method = req.method ?? 'GET';
  if (path === '/api/focus') {
    if (method === 'GET') { json(res, 200, snapshot?.on === true ? snapshot : { on: false }); return true; }
    if (method === 'PUT') {
      const b = obj(await read(req));
      if (!b || typeof b.on !== 'boolean') { json(res, 400, { message: 'Send the Focus snapshot as an object with `on`.' }); return true; }
      snapshot = b;
      if (!b.on) pending = [];
      json(res, 200, { ok: true });
      return true;
    }
    json(res, 405, { message: 'Method not allowed.' });
    return true;
  }
  if (path === '/api/focus/command' && method === 'POST') {
    const b = obj(await read(req));
    const type = typeof b?.type === 'string' ? b.type : '';
    if (!(FOCUS_COMMANDS as readonly string[]).includes(type)) { json(res, 400, { message: `Unknown Focus command. Use one of: ${FOCUS_COMMANDS.join(', ')}.` }); return true; }
    if (snapshot?.on !== true) { json(res, 409, { message: 'Focus is off.' }); return true; }
    if (pending.length >= MAX_PENDING) { json(res, 429, { message: 'Too many commands wait.' }); return true; }
    const c: FocusCommand = { id: ++seq, type: type as FocusCommandType };
    if (typeof b?.action === 'string') c.action = b.action.slice(0, 40);
    if (typeof b?.option === 'number' && Number.isInteger(b.option)) c.option = b.option;
    if (typeof b?.button === 'string') c.button = b.button.slice(0, 20);
    // A listening page gets the command at once; else it waits for the page. @req NFR:reactor/focus/agent.push
    if (listeners.size) for (const l of listeners) l(c);
    else pending.push(c);
    json(res, 200, { queued: c.id });
    return true;
  }
  if (path === '/api/focus/events' && method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(': ready\n\n');
    const send = (c: FocusCommand) => res.write(`event: command\ndata: ${JSON.stringify(c)}\n\n`);
    for (const c of pending) send(c);
    pending = [];
    listeners.add(send);
    req.on('close', () => listeners.delete(send));
    return true;
  }
  if (path === '/api/focus/commands' && method === 'GET') {
    const commands = pending;
    pending = [];
    json(res, 200, { commands });
    return true;
  }
  json(res, 404, { message: 'Not found.' });
  return true;
}
