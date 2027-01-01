import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createChatRoutes } from '../src/host/chat/routes';
import type { ChatView } from '../src/host/chat/types';

const view = (o: Partial<ChatView> = {}): ChatView => ({ chatId: 'c1', kind: 'pr', title: 'acme/app#7', prNumber: 7, repo: 'acme/app', state: 'idle', messages: [], queued: [], plan: false, commands: [], spawned: [], canDesktop: false, presence: 'offline', ...o });
let server: Server | undefined;
afterEach(() => { server?.close(); server = undefined; });

async function start(chat: Record<string, unknown>) {
  const routes = createChatRoutes(chat as never);
  server = createServer((req, res) => { void routes.handle(req, res, (req.url ?? '').split('?')[0]!).then((ok) => { if (!ok) { res.writeHead(404); res.end(); } }); });
  await new Promise<void>((ok) => server!.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  return { base, post: (p: string, b: unknown) => fetch(base + p, { method: 'POST', body: JSON.stringify(b) }) };
}

describe('chat routes', () => {
  // @req FR:reactor/chat/open.@http.open
  it('opens a chat on POST /api/chat and answers the view, or the plain reason', async () => {
    const open = vi.fn(async (repo: string, n: number) => (n === 7 ? { ok: true as const, view: view() } : { ok: false as const, status: 409, message: 'A cloud run has no chat in Reactor.', next: 'Open monitoring' }));
    const { post, base } = await start({ open });
    expect(await (await post('/api/chat', { prNumber: 7, repo: 'acme/app' })).json()).toMatchObject({ chatId: 'c1', prNumber: 7 });
    const no = await post('/api/chat', { prNumber: 8, repo: 'acme/app' });
    expect([no.status, await no.json()]).toEqual([409, { message: 'A cloud run has no chat in Reactor.', next: 'Open monitoring' }]);
    expect((await post('/api/chat', { prNumber: 'x', repo: 'acme/app' })).status).toBe(400);
    expect((await post('/api/chat', { prNumber: 7, repo: '../../etc' })).status).toBe(400);
    expect((await fetch(`${base}/api/chat`)).status).toBe(405);
  });
  // @req FR:reactor/chat/tori.context.api
  it('opens Tori with a PR attached, and attaches or detaches it by chat id', async () => {
    const openReactor = vi.fn(async () => ({ ok: true as const, view: view({ kind: 'reactor' }) }));
    const setContext = vi.fn(async () => ({ ok: true as const, view: view({ kind: 'reactor' }) }));
    const { post } = await start({ openReactor, setContext, view: () => view() });
    expect((await post('/api/chat', { reactor: true, context: { repo: 'acme/app', number: 7, chatId: 'c9' } })).status).toBe(200);
    expect(openReactor).toHaveBeenCalledWith({ repo: 'acme/app', number: 7, chatId: 'c9' });
    expect((await post('/api/chat', { reactor: true, context: { repo: 'no spaces/x y', number: 7 } })).status).toBe(400);
    await post('/api/chat', { reactor: true });
    expect(openReactor).toHaveBeenLastCalledWith(undefined);
    expect((await post('/api/chat/c1/context', { context: null })).status).toBe(200);
    expect(setContext).toHaveBeenLastCalledWith('c1', null);
    expect((await post('/api/chat/c1/context', { context: { repo: 'acme/app', number: 8 } })).status).toBe(200);
    expect(setContext).toHaveBeenLastCalledWith('c1', { repo: 'acme/app', number: 8 });
    expect((await post('/api/chat/c1/context', { context: { repo: 'acme/app' } })).status).toBe(400);
  });
  // @req FR:reactor/chat/open.@http.send
  // @req FR:reactor/chat/open.@http.interrupt
  // @req NFR:reactor/chat/no-prompt
  // @req FR:reactor/chat/open.@http.settings
  it('sends, interrupts, resets, and sets the settings by chat id, and has no permission route', async () => {
    const chat = { send: vi.fn(async () => ({ ok: true })), interrupt: vi.fn(async () => undefined), reset: vi.fn(async () => ({ ok: true as const })), settings: vi.fn(() => view({ plan: true })), view: () => view(), close: vi.fn(async () => undefined) };
    const { post, base } = await start(chat);
    expect(await (await post('/api/chat/c1/messages', { text: 'hi', interruptRun: true })).json()).toEqual({ ok: true });
    expect(chat.send).toHaveBeenCalledWith('c1', { text: 'hi', typed: true, interruptRun: true });
    expect((await post('/api/chat/c1/messages', { text: '' })).status).toBe(400);
    expect((await post('/api/chat/c1/interrupt', {})).status).toBe(200);
    expect(chat.interrupt).toHaveBeenCalledWith('c1');
    // @req FR:reactor/chat/reset
    expect((await post('/api/chat/c1/reset', {})).status).toBe(200);
    expect(chat.reset).toHaveBeenCalledWith('c1');
    // @req FR:reactor/chat/ask.question
    (chat as Record<string, unknown>).answer = vi.fn(async () => ({ ok: true as const }));
    const answer = (chat as unknown as { answer: ReturnType<typeof vi.fn> }).answer;
    expect((await post('/api/chat/c1/answer', { askId: 'a1', answers: { Q: 'A' } })).status).toBe(200);
    expect(answer).toHaveBeenCalledWith('c1', 'a1', { answers: { Q: 'A' } });
    expect((await post('/api/chat/c1/answer', { askId: 'a1', declined: true })).status).toBe(200);
    expect(answer).toHaveBeenLastCalledWith('c1', 'a1', { declined: true });
    expect((await post('/api/chat/c1/answer', { askId: 'a1' })).status).toBe(400);
    // @req FR:reactor/chat/send.now
    (chat as Record<string, unknown>).sendNow = vi.fn(async (_c: string, i: number) => (i === 0 ? { ok: true as const } : { ok: false as const, status: 409, message: 'That message is no longer queued.' }));
    expect((await post('/api/chat/c1/send-now', { index: 0, text: 'two' })).status).toBe(200);
    expect((chat as unknown as { sendNow: ReturnType<typeof vi.fn> }).sendNow).toHaveBeenCalledWith('c1', 0, 'two');
    expect((await post('/api/chat/c1/send-now', { index: 3, text: 'x' })).status).toBe(409);
    expect((await post('/api/chat/c1/send-now', { text: 'x' })).status).toBe(400);
    // @req NFR:reactor/chat/no-prompt
    expect((await post('/api/chat/c1/permissions/p1', { decision: 'allow' })).status).toBe(404);
    expect((await post('/api/chat/c1/settings', { plan: true })).status).toBe(200);
    expect((await fetch(`${base}/api/chat/c1`, { method: 'DELETE' })).status).toBe(200);
    expect(chat.close).toHaveBeenCalledWith('c1');
  });
  // @req FR:reactor/chat/open.@http.open
  // @req FR:reactor/chat/open.@http.view
  // @req FR:reactor/chat/open.@http.desktop
  it('opens the Reactor chat, reads a chat by id, and opens its session in Claude Desktop on an explicit POST', async () => {
    const chat = { openReactor: vi.fn(async () => ({ ok: true as const, view: view({ kind: 'reactor', title: 'Reactor' }) })), view: (id: string) => (id === 'c1' ? view() : undefined), desktop: vi.fn(async (id: string) => (id === 'c1' ? { ok: true as const } : { ok: false as const, status: 409, message: 'This chat has no saved session to open yet.' })) };
    const { post, base } = await start(chat);
    expect(await (await post('/api/chat', { reactor: true })).json()).toMatchObject({ kind: 'reactor' });
    expect(await (await fetch(`${base}/api/chat/c1`)).json()).toMatchObject({ chatId: 'c1' });
    expect((await fetch(`${base}/api/chat/zzz`)).status).toBe(404);
    expect((await post('/api/chat/c1/desktop', {})).status).toBe(200);
    chat.view = () => view();
    const no = await post('/api/chat/c2/desktop', {});
    expect(no.status).toBe(409);
    expect((await fetch(`${base}/api/chat/c1/desktop`)).status).toBe(405);
  });
  // @req FR:reactor/releases/engage.open
  it('opens the chat of an agent on POST /api/agents/open, or answers the plain reason', async () => {
    const openAgent = vi.fn(async (id: string) => (id === 's1' ? { ok: true as const, view: view({ kind: 'agent' } as never) } : { ok: false as const, status: 404, message: 'That agent is not listed. Its session may be gone.' }));
    const { post, base } = await start({ openAgent });
    expect(await (await post('/api/agents/open', { id: 's1' })).json()).toMatchObject({ chatId: 'c1', kind: 'agent' });
    const no = await post('/api/agents/open', { id: 'zz' });
    expect([no.status, await no.json()]).toEqual([404, { message: 'That agent is not listed. Its session may be gone.' }]);
    expect((await post('/api/agents/open', {})).status).toBe(400);
    expect((await fetch(`${base}/api/agents/open`)).status).toBe(405);
  });
  // @req FR:reactor/chat/presence.states.http
  it('answers the state of a PR agent without opening a chat', async () => {
    const chat = { presence: vi.fn((repo: string, n: number) => (repo === 'acme/app' && n === 7 ? 'available' : 'offline')) };
    const { base } = await start(chat);
    expect(await (await fetch(`${base}/api/chat/presence?repo=acme/app&pr=7`)).json()).toEqual({ presence: 'available' });
    expect(await (await fetch(`${base}/api/chat/presence?repo=acme/app&pr=8`)).json()).toEqual({ presence: 'offline' });
    expect((await fetch(`${base}/api/chat/presence?repo=bad&pr=x`)).status).toBe(400);
  });
  // @req FR:reactor/chat/open.@http.stream
  // @req NFR:reactor/chat/local
  it('streams the events of a chat as server-sent events, and answers 404 for a chat that is gone', async () => {
    let push: (e: unknown) => void = () => undefined;
    const chat = { subscribe: vi.fn((_id: string, fn: (e: unknown) => void) => { push = fn; fn({ type: 'view', view: view() }); return () => undefined; }), view: (id: string) => (id === 'c1' ? view() : undefined) };
    const { base } = await start(chat);
    expect((await fetch(`${base}/api/chat/zzz/events`)).status).toBe(404);
    const res = await fetch(`${base}/api/chat/c1/events`);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    push({ type: 'delta', id: 'm1', text: 'Hi' });
    let got = '';
    while (!got.includes('delta')) got += new TextDecoder().decode((await reader.read()).value);
    expect(got).toContain('event: view');
    expect(got).toContain('"text":"Hi"');
    await reader.cancel();
  });
});

describe('the activity route', () => {
  // @req FR:reactor/chat/activity.feed
  it('answers the feed of a PR by its encoded key with since passed on, and refuses a bad key and any other method', async () => {
    const activity = vi.fn((k: string, since?: string) => [{ id: 'req:1', key: k, since }]);
    const { base, post } = await start({ activity });
    const ok = await fetch(`${base}/api/chat/${encodeURIComponent('acme/app#7')}/activity?since=2026-12-26T09:00:00Z`);
    expect([ok.status, await ok.json()]).toEqual([200, { key: 'acme/app#7', events: [{ id: 'req:1', key: 'acme/app#7', since: '2026-12-26T09:00:00Z' }] }]);
    expect((await fetch(`${base}/api/chat/${encodeURIComponent('no key')}/activity`)).status).toBe(400);
    expect((await post(`/api/chat/${encodeURIComponent('acme/app#7')}/activity`, {})).status).toBe(405);
  });
});
