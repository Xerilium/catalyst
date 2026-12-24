import { afterEach, describe, expect, it } from 'vitest';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { startHost, type RunningHost } from '../src/host/serve';
import { createStore } from '../src/host/store';
import { resetFocus } from '../src/host/focus-routes';

const empty: QueueList = { v: 1, at: '2026-12-17T10:00:00Z', user: 'me', rows: [], stalled: 0, hidden: 0 } as never;
let host: RunningHost | undefined;
afterEach(async () => { await host?.close(); host = undefined; resetFocus(); });
const up = async () => { host = await startHost({ store: createStore({ read: async () => empty, ttlMs: 60_000, now: Date.now }), port: 0 }); return `http://127.0.0.1:${host.port}`; };
const snap = { on: true, position: 1, total: 2, minutesLeft: 5, queue: [{ pr: 'a/r#1', title: 'One', why: 'Blocker · 1 min', minutes: 1 }], current: { pr: 'a/r#1', title: 'One', why: 'Blocker · 1 min', recommendation: 'Approve it', primary: { id: 'approve', label: 'Approve' }, alternatives: [{ id: 'skip', label: 'Skip' }] } };
const put = (base: string, body: unknown) => fetch(`${base}/api/focus`, { method: 'PUT', body: JSON.stringify(body) });
const cmd = (base: string, body: unknown) => fetch(`${base}/api/focus/command`, { method: 'POST', body: JSON.stringify(body) });

// @req FR:reactor/focus/agent.read
describe('Focus routes', () => {
  // @req FR:reactor/focus/agent.read.off
  it('answers on: false while Focus is off', async () => {
    const base = await up();
    expect(await (await fetch(`${base}/api/focus`)).json()).toEqual({ on: false });
  });
  // @req FR:reactor/focus/agent.read.card
  it('serves the queue, the current card, and why it is next once the page publishes them', async () => {
    const base = await up();
    expect((await put(base, snap)).status).toBe(200);
    const got = await (await fetch(`${base}/api/focus`)).json() as typeof snap;
    expect(got.current.primary).toEqual({ id: 'approve', label: 'Approve' });
    expect(got.queue[0]!.why).toBe('Blocker · 1 min');
  });
  it('keeps a bad snapshot out', async () => {
    const base = await up();
    expect((await put(base, 'nope')).status).toBe(400);
    expect(await (await fetch(`${base}/api/focus`)).json()).toEqual({ on: false });
  });
  // @req FR:reactor/focus/agent.act
  // @req FR:reactor/focus/agent.act.kinds
  it('queues a command for the page, and the page drains each one once', async () => {
    const base = await up();
    await put(base, snap);
    const r = await cmd(base, { type: 'run', action: 'approve' });
    expect(r.status).toBe(200);
    await cmd(base, { type: 'skip' });
    const first = await (await fetch(`${base}/api/focus/commands`)).json() as { commands: { type: string; action?: string }[] };
    expect(first.commands.map((c) => c.type)).toEqual(['run', 'skip']);
    expect(first.commands[0]!.action).toBe('approve');
    expect((await (await fetch(`${base}/api/focus/commands`)).json() as { commands: unknown[] }).commands).toEqual([]);
  });
  it('refuses a command it does not know, and a command while Focus is off', async () => {
    const base = await up();
    expect((await cmd(base, { type: 'skip' })).status).toBe(409);
    await put(base, snap);
    expect((await cmd(base, { type: 'merge' })).status).toBe(400);
    expect((await cmd(base, { type: 'close' })).status).toBe(400);
  });
  // @req FR:reactor/focus/agent.act.nomerge
  it('has no command that merges', async () => {
    const base = await up();
    await put(base, snap);
    for (const type of ['merge', 'close-pr', 'approve-and-merge']) expect((await cmd(base, { type })).status).toBe(400);
  });
  // @req FR:reactor/focus/agent.private
  it('refuses a request from another origin', async () => {
    const base = await up();
    const res = await fetch(`${base}/api/focus`, { headers: { Origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
  });
});

// @req NFR:reactor/focus/agent.push
describe('Focus command stream', () => {
  const open = async (base: string) => {
    const res = await fetch(`${base}/api/focus/events`);
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let text = '';
    const until = async (re: RegExp) => { for (let i = 0; i < 50 && !re.test(text); i++) { const { value } = await reader.read(); text += dec.decode(value); } return text; };
    return { res, until, close: () => void reader.cancel() };
  };
  it('pushes a command to the page at once, and queues none for a later poll', async () => {
    const base = await up();
    await put(base, snap);
    const s = await open(base);
    expect(s.res.headers.get('content-type')).toMatch(/text\/event-stream/);
    await s.until(/: ready/);
    await cmd(base, { type: 'skip' });
    const got = await s.until(/event: command\ndata: .*skip/);
    expect(got).toMatch(/event: command\ndata: \{"id":1,"type":"skip"\}/);
    expect((await (await fetch(`${base}/api/focus/commands`)).json() as { commands: unknown[] }).commands).toEqual([]);
    s.close();
  });
  it('sends the commands that waited when the stream opens', async () => {
    const base = await up();
    await put(base, snap);
    await cmd(base, { type: 'next' });
    const s = await open(base);
    expect(await s.until(/event: command/)).toMatch(/"type":"next"/);
    s.close();
  });
});
