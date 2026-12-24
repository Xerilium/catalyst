import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifyRole, createAgents, type SessionEvent, type SessionInfo, type SessionTools } from '../src/host/agents';

const dir = () => mkdtempSync(join(tmpdir(), 'reactor-agents-'));

const rig = (sessions: SessionInfo[], events: Record<string, SessionEvent[]> = {}) => {
  let at = Date.parse('2026-12-24T10:00:00Z');
  const sent: [string, string][] = [];
  const raised: { id: string; text: string; action?: { label: string; path: string } }[] = [];
  const cleared: string[] = [];
  const tools: SessionTools = {
    list: async () => sessions,
    events: async (id) => events[id] ?? [],
    send: async (id, text) => { sent.push([id, text]); },
  };
  const agents = createAgents({ file: join(dir(), 'agents.json'), tools, now: () => at, raise: (n) => raised.push(n), clear: (id) => cleared.push(id) });
  return { agents, sent, raised, cleared, sessions, events, tick: (ms: number) => { at += ms; } };
};
const s = (id: string, title: string, o: Partial<SessionInfo> = {}): SessionInfo => ({ id, title, folder: 'catalyst', lastActivity: '2026-12-24T09:00:00Z', working: false, ...o });

// @req FR:reactor/releases/agents.role
describe('the role of a session', () => {
  it('comes from the title', () => {
    const cases: [string, string | undefined][] = [
      ['Chief of Staff', 'cos'], ['CoS daily', 'cos'], ['CIO', 'cio'], ['The CTO desk', 'cto'], ['Architect review', 'architect'],
      ['Release manager', 'release-manager'], ['Catalyst lead', 'lead'], ['Billing manager', 'manager'], ['🧰 v16', 'release'], ['v2.1 agent', 'release'], ['Fix the tests', undefined],
    ];
    for (const [title, role] of cases) expect(classifyRole(title), title).toBe(role);
  });
});

// @req FR:reactor/releases/agents.list
describe('the agents list', () => {
  it('lists sessions from the session tools with role, scope and last activity, and marks a vanished one gone', async () => {
    const r = rig([s('a', 'Catalyst lead'), s('b', '🧰 v16')]);
    expect((await r.agents.list()).map((a) => [a.id, a.role, a.lastAt, a.gone])).toEqual([['a', 'lead', '2026-12-24T09:00:00Z', undefined], ['b', 'release', '2026-12-24T09:00:00Z', undefined]]);
    r.sessions.pop();
    const after = await r.agents.list();
    expect(after.find((a) => a.id === 'b')).toMatchObject({ gone: true });
  });
  it('keeps the role and scopes the owner set, several agents on one scope, and filters by scope', async () => {
    const r = rig([s('a', 'Catalyst lead'), s('b', 'Release manager'), s('c', 'Fix the tests')]);
    await r.agents.list();
    expect((await r.agents.update('c', { role: 'manager', scopes: [{ kind: 'repo', name: 'acme/hub' }] }))?.role).toBe('manager');
    await r.agents.update('a', { scopes: [{ kind: 'repo', name: 'acme/hub' }] });
    await r.agents.update('b', { scopes: [{ kind: 'repo', name: 'acme/hub' }, { kind: 'release', name: 'v16' }] });
    expect((await r.agents.list('acme/hub')).map((a) => a.id)).toEqual(['a', 'b', 'c']);
    expect((await r.agents.list('v16')).map((a) => a.id)).toEqual(['b']);
    expect(await r.agents.update('nope', { role: 'lead' })).toBeUndefined();
  });
  it('never puts a transcript in the view', async () => {
    const r = rig([s('a', 'Lead')], { a: [{ at: '2026-12-24T09:30:00Z', kind: 'message', from: 'agent', text: 'SECRET CODE' }] });
    expect(JSON.stringify(await r.agents.list())).not.toContain('SECRET CODE');
  });
});

// @req FR:reactor/releases/attention.badge
describe('the unread count', () => {
  it('counts the agent messages after the last read, with the level of the loudest', async () => {
    const r = rig([s('a', 'Lead'), s('b', 'CTO')], {
      a: [{ at: '2026-12-24T09:10:00Z', kind: 'message', from: 'agent', text: 'done' }, { at: '2026-12-24T09:20:00Z', kind: 'message', from: 'agent', text: 'x', level: 'needs-you' }],
      b: [{ at: '2026-12-24T09:10:00Z', kind: 'message', from: 'owner', text: 'hi' }, { at: '2026-12-24T09:11:00Z', kind: 'message', from: 'agent', text: 'fyi' }],
    });
    expect(await r.agents.unread()).toEqual({ count: 3, needsYou: 1 });
    const list = await r.agents.list();
    expect(list.find((a) => a.id === 'a')).toMatchObject({ unread: 2, level: 'needs-you' });
    expect(list.find((a) => a.id === 'b')).toMatchObject({ unread: 1, level: 'fyi' });
    await r.agents.read('a');
    expect(await r.agents.unread()).toEqual({ count: 1, needsYou: 0 });
  });
});

// @req FR:reactor/releases/engage.send
describe('sending to an agent', () => {
  it('sends through the session tools, and never changes the mode of the target', async () => {
    const r = rig([s('a', 'Catalyst lead', { mode: 'default' })]);
    expect(await r.agents.send('a', 'status?')).toEqual({ state: 'sent' });
    expect(r.sent).toEqual([['a', 'status?']]);
    expect(await r.agents.status('a')).toMatchObject({ mode: 'default', presence: 'available' });
    expect(Object.keys(r.agents)).not.toContain('setMode');
  });
  it('queues a message while the target works, and sends it when the turn ends', async () => {
    const r = rig([s('a', 'Lead', { working: true })]);
    expect(await r.agents.send('a', 'one')).toEqual({ state: 'queued' });
    expect(await r.agents.send('a', 'two')).toEqual({ state: 'queued' });
    expect(r.sent).toEqual([]);
    expect((await r.agents.status('a'))?.queued).toBe(2);
    r.sessions[0]!.working = false;
    await r.agents.pump();
    expect(r.sent).toEqual([['a', 'one'], ['a', 'two']]);
  });
  it('refuses a session that is gone and an empty message', async () => {
    const r = rig([s('a', 'Lead')]);
    expect(await r.agents.send('zzz', 'hi')).toEqual({ state: 'gone' });
    expect(await r.agents.send('a', '  ')).toEqual({ state: 'empty' });
  });
});

// @req FR:reactor/releases/engage.held
describe('a message held for approval', () => {
  it('raises one notice with Open in Claude Desktop, and clears it when the target reads the message', async () => {
    const r = rig([s('a', 'Catalyst lead')]);
    r.events.a = [{ at: '2026-12-24T10:00:05Z', kind: 'held', text: 'Read message' }];
    await r.agents.send('a', 'status?');
    await r.agents.send('a', 'again');
    expect(r.raised).toHaveLength(1);
    expect(r.raised[0]).toMatchObject({ id: 'agent-held:a', text: 'Lead is waiting for approval to read your message.', action: { label: 'Open in Claude Desktop' } });
    expect(await r.agents.status('a')).toMatchObject({ held: { text: 'status?' } });
    r.events.a = [...r.events.a!, { at: '2026-12-24T10:01:00Z', kind: 'read' }];
    await r.agents.pump();
    expect(r.cleared).toEqual(['agent-held:a']);
    expect((await r.agents.status('a'))?.held).toBeUndefined();
  });
  it('names the agent by its title when it has no role', async () => {
    const r = rig([s('a', 'Fix the tests')]);
    r.events.a = [{ at: '2026-12-24T10:00:05Z', kind: 'held' }];
    await r.agents.send('a', 'hi');
    expect(r.raised[0]!.text).toBe('Fix the tests is waiting for approval to read your message.');
  });
});

// @req FR:reactor/releases/agents.list
describe('the agent routes', () => {
  it('serves the list, the role change, the unread count, a send and its status over HTTP', async () => {
    const { createAgentRoutes } = await import('../src/host/agents-routes');
    const { Readable } = await import('node:stream');
    const r = rig([s('a', 'Catalyst lead')], { a: [{ at: '2026-12-24T09:10:00Z', kind: 'message', from: 'agent', text: 'done' }] });
    const routes = createAgentRoutes(r.agents);
    const call = async (method: string, path: string, body?: unknown) => {
      const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { url: path, method }) as never;
      const out: { status?: number; text?: string } = {};
      const res = { writeHead: (c: number) => { out.status = c; }, end: (t?: string) => { out.text = t; } } as never;
      const handled = await routes.handle(req, res, path.split('?')[0]!);
      return { handled, status: out.status, json: out.text ? JSON.parse(out.text) : undefined };
    };
    expect((await call('GET', '/api/agents')).json).toMatchObject({ bridge: { available: true } });
    expect((await call('GET', '/api/agents')).json.agents[0]).toMatchObject({ id: 'a', role: 'lead', unread: 1 });
    expect((await call('PUT', '/api/agents/a', { scopes: [{ kind: 'repo', name: 'acme/hub' }] })).json.scopes).toEqual([{ kind: 'repo', name: 'acme/hub' }]);
    expect((await call('GET', '/api/agents?scope=acme/hub')).json.agents).toHaveLength(1);
    expect((await call('GET', '/api/agents?scope=other')).json.agents).toHaveLength(0);
    expect((await call('GET', '/api/agents/unread')).json).toEqual({ count: 1, needsYou: 0 });
    expect((await call('POST', '/api/agents/read', { id: 'a' })).status).toBe(200);
    expect((await call('POST', '/api/agents/a/send', { text: 'hi' })).json).toEqual({ state: 'sent' });
    expect((await call('POST', '/api/agents/zzz/send', { text: 'hi' })).status).toBe(404);
    expect((await call('GET', '/api/agents/a/status')).json).toMatchObject({ presence: 'available', role: 'lead' });
    expect((await call('POST', '/api/agents/a/desktop')).status).toBe(409);
    expect((await call('POST', '/api/agents/open', {})).handled).toBe(false);
  });
});

// @req FR:reactor/releases/agents.list
describe('a host with no session tools', () => {
  it('answers an empty list with the reason in plain words', async () => {
    const { noSessionTools, createAgents } = await import('../src/host/agents');
    const a = createAgents({ tools: noSessionTools, raise: () => undefined, clear: () => undefined });
    expect(await a.list()).toEqual([]);
    expect(a.bridge()).toEqual({ available: false, reason: 'Open Reactor from Claude Desktop to list its sessions.' });
    expect(await a.send('x', 'hi')).toEqual({ state: 'gone' });
  });
});

// @req FR:reactor/releases/agents.list
describe('the mock session tools', () => {
  it('list three agents, and hold a message to the release manager for approval', async () => {
    const { mockSessionTools } = await import('../src/host/agents-mock');
    const raised: string[] = [];
    const a = createAgents({ tools: mockSessionTools(), raise: (n) => raised.push(n.text), clear: () => undefined });
    const list = await a.list();
    expect(list.map((x) => [x.role, x.presence])).toEqual([['lead', 'working'], ['release-manager', 'available'], ['release', 'available']]);
    expect(await a.unread()).toEqual({ count: 4, needsYou: 1 });
    await a.send('mock_rm', 'hello');
    expect(raised).toEqual(['Release manager is waiting for approval to read your message.']);
  });
});
