/**
 * The chat routes. The host handler checks the origin before it calls them, and the host listens on the loopback address only.
 * @req FR:reactor/chat/open.@http
 * @req NFR:reactor/chat/local
 */
import { readJsonObject } from '../http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ChatApi } from './chat';

export interface ChatRoutes { handle(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> }

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};
const no = (res: ServerResponse) => json(res, 405, { message: 'Method not allowed.' });
/** A message with an image can be large. */
const MAX_BODY = 10_000_000;
const body = (req: IncomingMessage): Promise<Record<string, unknown>> => readJsonObject(req, MAX_BODY);
const REPO = /^[\w.-]+\/[\w.-]+$/;

/** The PR of a context body, or undefined when it is not one. */
function contextOf(b: Record<string, unknown> | undefined): { repo: string; number: number; chatId?: string } | undefined {
  if (!b || typeof b.repo !== 'string' || !REPO.test(b.repo) || !Number.isInteger(b.number) || (b.number as number) < 1) return undefined;
  return { repo: b.repo, number: b.number as number, ...(typeof b.chatId === 'string' && /^[\w-]+$/.test(b.chatId) ? { chatId: b.chatId } : {}) };
}

export function createChatRoutes(chat: ChatApi): ChatRoutes {
  return {
    async handle(req, res, path) {
      // The chat of an agent of the owner. @req FR:reactor/releases/engage.open
      if (path === '/api/agents/open') {
        if ((req.method ?? 'GET') !== 'POST') { no(res); return true; }
        const b = await body(req);
        if (typeof b.id !== 'string' || !b.id) { json(res, 400, { message: 'Send the id of the agent.' }); return true; }
        const r = await chat.openAgent(b.id);
        if (r.ok) json(res, 200, r.view); else json(res, r.status, { message: r.message });
        return true;
      }
      if (path !== '/api/chat' && !path.startsWith('/api/chat/')) return false;
      const method = req.method ?? 'GET';
      // The state of a PR agent, with no chat opened. @req FR:reactor/chat/presence.states.http
      if (path === '/api/chat/presence') {
        if (method !== 'GET') { no(res); return true; }
        const q = new URL(req.url ?? '', 'http://localhost').searchParams;
        const repo = q.get('repo') ?? '';
        const n = Number(q.get('pr'));
        if (!REPO.test(repo) || !Number.isInteger(n) || n < 1) { json(res, 400, { message: 'Send the repo and the PR number.' }); return true; }
        const reply = chat.reply?.(repo, n);
        json(res, 200, { presence: chat.presence(repo, n), ...(reply ? { reply } : {}) });
        return true;
      }
      if (path === '/api/chat') {
        if (method !== 'POST') { no(res); return true; }
        const b = await body(req);
        if (b.reactor === true) {
          const ctx = b.context && typeof b.context === 'object' ? (b.context as Record<string, unknown>) : undefined;
          if (b.context !== undefined && !contextOf(ctx)) { json(res, 400, { message: 'Send the repo and the number of the PR.' }); return true; }
          const r = await chat.openReactor(contextOf(ctx));
          if (r.ok) json(res, 200, r.view); else json(res, r.status, { message: r.message, ...(r.next ? { next: r.next } : {}) });
          return true;
        }
        if (typeof b.repo !== 'string' || !REPO.test(b.repo) || !Number.isInteger(b.prNumber) || (b.prNumber as number) < 1) { json(res, 400, { message: 'Send the repo and the number of the PR.' }); return true; }
        const r = await chat.open(b.repo, b.prNumber as number);
        if (r.ok) json(res, 200, r.view); else json(res, r.status, { message: r.message, ...(r.next ? { next: r.next } : {}) });
        return true;
      }
      // The activity feed of a PR, with no chat open. @req FR:reactor/chat/activity.feed
      const feed = /^\/api\/chat\/([^/]+)\/activity$/.exec(path);
      if (feed) {
        if (method !== 'GET') { no(res); return true; }
        let key = '';
        try { key = decodeURIComponent(feed[1]!); } catch { /* A bad escape is a bad key. */ }
        if (!/^[\w.-]+\/[\w.-]+#\d+$/.test(key)) { json(res, 400, { message: 'Send the PR as owner/repo#12.' }); return true; }
        const since = new URL(req.url ?? '', 'http://localhost').searchParams.get('since') ?? undefined;
        json(res, 200, { key, events: chat.activity(key, since) });
        return true;
      }
      const m = /^\/api\/chat\/([\w-]+)(?:\/(messages|events|interrupt|settings|desktop|reset|answer|cancel|send-now|context))?$/.exec(path);
      if (!m) { json(res, 404, { message: 'Not found.' }); return true; }
      const id = m[1]!;
      if (!m[2]) {
        if (method === 'GET') { const v = chat.view(id); if (v) json(res, 200, v); else json(res, 404, { message: 'This chat is closed.' }); return true; }
        if (method !== 'DELETE') { no(res); return true; }
        await chat.close(id);
        json(res, 200, { ok: true });
        return true;
      }
      if (m[2] === 'events') {
        if (method !== 'GET') { no(res); return true; }
        if (!chat.view(id)) { json(res, 404, { message: 'This chat is closed.' }); return true; }
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(': ready\n\n');
        const off = chat.subscribe(id, (e) => { res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`); });
        req.on('close', off);
        return true;
      }
      if (method !== 'POST') { no(res); return true; }
      if (!chat.view(id)) { json(res, 404, { message: 'This chat is closed.' }); return true; }
      const b = await body(req);
      if (m[2] === 'messages') {
        const text = typeof b.text === 'string' ? b.text : '';
        const attachments = Array.isArray(b.attachments) ? (b.attachments as { mediaType?: unknown; data?: unknown }[]).map((a) => ({ mediaType: String(a.mediaType), data: String(a.data) })) : undefined;
        if (!text.trim() && !attachments?.length) { json(res, 400, { message: 'Write a message first.' }); return true; }
        const r = await chat.send(id, { text, ...(attachments ? { attachments } : {}), ...(b.interruptRun === true ? { interruptRun: true } : {}) });
        if (r.ok) json(res, 200, r); else json(res, r.status, { message: r.message, ...(r.next ? { next: r.next } : {}) });
        return true;
      }
      if (m[2] === 'desktop') {
        const r = await chat.desktop(id);
        if (r.ok) json(res, 200, r); else json(res, r.status, { message: r.message });
        return true;
      }
      if (m[2] === 'reset') {
        const r = await chat.reset(id);
        if (r.ok) json(res, 200, r); else json(res, r.status, { message: r.message, ...(r.next ? { next: r.next } : {}) });
        return true;
      }
      // A queued message the owner takes back. @req FR:reactor/chat/queue.cancel
      if (m[2] === 'cancel') {
        if (!Number.isInteger(b.index) || typeof b.text !== 'string') { json(res, 400, { message: 'Send the place and the text of the message.' }); return true; }
        const r = await chat.cancel(id, b.index as number, b.text);
        if (r.ok) json(res, 200, r); else json(res, r.status, { message: r.message });
        return true;
      }
      // Interrupts the step that runs and delivers a queued message at once. @req FR:reactor/chat/send.now
      if (m[2] === 'send-now') {
        if (!Number.isInteger(b.index) || typeof b.text !== 'string') { json(res, 400, { message: 'Send the place and the text of the message.' }); return true; }
        const r = await chat.sendNow(id, b.index as number, b.text);
        if (r.ok) json(res, 200, r); else json(res, r.status, { message: r.message });
        return true;
      }
      // The answer of the owner to a question of the agent, or a skip. @req FR:reactor/chat/ask.question
      if (m[2] === 'answer') {
        const raw = b.answers && typeof b.answers === 'object' ? (b.answers as Record<string, unknown>) : undefined;
        const answers = raw ? Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, String(v)])) : undefined;
        if (typeof b.askId !== 'string' || (!answers && b.declined !== true)) { json(res, 400, { message: 'Send the question and its answers, or skip it.' }); return true; }
        const r = await chat.answer(id, b.askId, answers ? { answers } : { declined: true });
        if (r.ok) json(res, 200, r); else json(res, r.status, { message: r.message });
        return true;
      }
      // Attach a PR to Tori, or detach it. @req FR:reactor/chat/tori.context.api
      if (m[2] === 'context') {
        const ctx = b.context === null ? null : contextOf(b.context && typeof b.context === 'object' ? (b.context as Record<string, unknown>) : undefined);
        if (ctx === undefined) { json(res, 400, { message: 'Send the repo and the number of the PR, or null.' }); return true; }
        const r = await chat.setContext(id, ctx);
        if (r.ok) json(res, 200, r.view); else json(res, r.status, { message: r.message });
        return true;
      }
      if (m[2] === 'interrupt') { await chat.interrupt(id); json(res, 200, { ok: true }); return true; }
      if (m[2] === 'settings') { json(res, 200, chat.settings(id, { ...(typeof b.model === 'string' ? { model: b.model } : {}), ...(typeof b.effort === 'string' ? { effort: b.effort } : {}), ...(typeof b.plan === 'boolean' ? { plan: b.plan } : {}) })); return true; }
      json(res, 404, { message: 'Not found.' });
      return true;
    },
  };
}
