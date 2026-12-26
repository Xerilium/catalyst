import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifyRole, createAgents, noSessionTools, type SessionEvent, type SessionInfo, type SessionTools } from '../src/host/agents';

const dir = () => mkdtempSync(join(tmpdir(), 'reactor-agents-'));
const LINK = 'claude://claude.ai/epitaxy/local_';

const rig = (sessions: SessionInfo[], events: Record<string, SessionEvent[]> = {}, o: { repoOf?: (cwd: string) => string | undefined; open?: (link: string) => Promise<boolean> } = {}) => {
  const at = Date.parse('2026-12-24T10:00:00Z');
  const sent: [string, string][] = [];
  const raised: { id: string; text: string; action?: { label: string; path: string } }[] = [];
  const cleared: string[] = [];
  const calls = { list: 0, events: 0 };
  const tools: SessionTools = {
    list: async () => { calls.list++; return sessions.map((x) => ({ ...x })); },
    events: async (id) => { calls.events++; return events[id] ?? []; },
    send: async (id, text) => { sent.push([id, text]); },
  };
  const agents = createAgents({ file: join(dir(), 'agents.json'), tools, now: () => at, raise: (n) => raised.push(n), clear: (id) => cleared.push(id), ...(o.repoOf ? { repoOf: o.repoOf } : {}), ...(o.open ? { open: o.open } : {}) });
  return { agents, sent, raised, cleared, sessions, events, calls };
};
const s = (id: string, title: string, o: Partial<SessionInfo> = {}): SessionInfo => ({ id, title, folder: 'catalyst', lastActivity: '2026-12-24T09:00:00Z', working: false, state: 'idle', live: true, link: `${LINK}${id}`, ...o });

// @req FR:reactor/releases/agents.role
describe('the role of a session', () => {
  it('comes from the title, or else from the group', () => {
    const cases: [string, string | undefined][] = [
      ['Chief of Staff', 'cos'], ['CoS daily', 'cos'], ['CIO', 'cio'], ['The CTO desk', 'cto'], ['Architect review', 'architect'],
      ['Release manager', 'release-manager'], ['Catalyst lead', 'lead'], ['Billing manager', 'manager'], ['🧰 v16', 'release'], ['v2.1 agent', 'release'], ['Fix the tests', undefined],
    ];
    for (const [title, role] of cases) expect(classifyRole(title), title).toBe(role);
    expect(classifyRole('Fix the tests', 'Release v16')).toBe('release');
    expect(classifyRole('Lead notes', 'CTO')).toBe('lead');
  });
});

// @req FR:reactor/releases/agents.list
describe('the agents list', () => {
  it('lists sessions from the session tools with role, scope and last activity, and marks a vanished one gone', async () => {
    const r = rig([s('local_a', 'Catalyst lead'), s('local_b', '🧰 v16')]);
    expect((await r.agents.list()).map((a) => [a.id, a.role, a.lastAt, a.gone])).toEqual([['local_a', 'lead', '2026-12-24T09:00:00Z', undefined], ['local_b', 'release', '2026-12-24T09:00:00Z', undefined]]);
    r.sessions.pop();
    expect((await r.agents.list()).find((a) => a.id === 'local_b')).toMatchObject({ gone: true, presence: 'offline' });
  });
  // @req FR:reactor/releases/agents.presence
  it('maps the state of Desktop to presence: working, needing input, available, offline', async () => {
    const r = rig([s('local_w', 'A', { working: true, state: 'working' }), s('local_n', 'B', { state: 'needs_input' }), s('local_u', 'C', { state: 'unread' }), s('local_i', 'D'), s('local_o', 'E', { live: false })]);
    const v = Object.fromEntries((await r.agents.list()).map((a) => [a.id, a]));
    expect([v.local_w!.presence, v.local_n!.presence, v.local_u!.presence, v.local_i!.presence, v.local_o!.presence]).toEqual(['working', 'available', 'available', 'available', 'offline']);
    expect(v.local_n!.needsInput).toBe(true);
    expect(v.local_w!.needsInput).toBeUndefined();
  });
  it('shows the permission mode only for a session that reports one, and `unknown` for the others, never a guess', async () => {
    const r = rig([s('local_a', 'A', { mode: 'default' }), s('local_b', 'B')]);
    const v = await r.agents.list();
    expect(v.map((a) => a.mode)).toEqual(['default', 'unknown']);
    expect(await r.agents.status('local_b')).toMatchObject({ mode: 'unknown' });
  });
  // @req FR:reactor/releases/agents.scope.auto
  it('links a session to the repo of its folder and carries its PR number', async () => {
    const r = rig([s('local_a', 'Fix', { cwd: '/w/hub', prNumber: 7 })], {}, { repoOf: (cwd) => (cwd === '/w/hub' ? 'acme/hub' : undefined) });
    const [a] = await r.agents.list();
    expect(a).toMatchObject({ prNumber: 7, scopes: [{ kind: 'repo', name: 'acme/hub', auto: true }] });
    expect((await r.agents.list('acme/hub')).map((x) => x.id)).toEqual(['local_a']);
    // An owner scope is kept, the automatic one is not saved.
    await r.agents.update('local_a', { scopes: [{ kind: 'release', name: 'v16' }, { kind: 'repo', name: 'acme/hub', auto: true }] });
    expect((await r.agents.list())[0]!.scopes).toEqual([{ kind: 'release', name: 'v16' }, { kind: 'repo', name: 'acme/hub', auto: true }]);
  });
  it('keeps the role and scopes the owner set, several agents on one scope, and filters by scope', async () => {
    const r = rig([s('local_a', 'Catalyst lead'), s('local_b', 'Release manager'), s('local_c', 'Fix the tests')]);
    await r.agents.list();
    expect((await r.agents.update('local_c', { role: 'manager', scopes: [{ kind: 'repo', name: 'acme/hub' }] }))?.role).toBe('manager');
    await r.agents.update('local_a', { scopes: [{ kind: 'repo', name: 'acme/hub' }] });
    await r.agents.update('local_b', { scopes: [{ kind: 'repo', name: 'acme/hub' }, { kind: 'release', name: 'v16' }] });
    expect((await r.agents.list('acme/hub')).map((a) => a.id)).toEqual(['local_a', 'local_b', 'local_c']);
    expect((await r.agents.list('v16')).map((a) => a.id)).toEqual(['local_b']);
    expect(await r.agents.update('nope', { role: 'lead' })).toBeUndefined();
  });
  // @req FR:reactor/releases/agents.private
  // @req FR:reactor/releases/agents.list.private
  it('reads no transcript to list, and never puts one in the view', async () => {
    const r = rig([s('local_a', 'Lead', { state: 'unread' })], { local_a: [{ at: '2026-12-24T09:30:00Z', kind: 'message', from: 'agent', text: 'SECRET CODE' }] });
    expect(JSON.stringify(await r.agents.list())).not.toContain('SECRET CODE');
    await r.agents.unread();
    expect(r.calls.events).toBe(0);
  });
});

// @req FR:reactor/releases/attention.badge
describe('the unread count', () => {
  it('counts the sessions that are unread or need input, with the level, and a read clears it until new activity', async () => {
    const r = rig([s('local_a', 'Lead', { state: 'unread' }), s('local_b', 'CTO', { state: 'needs_input' }), s('local_c', 'CIO')]);
    expect(await r.agents.unread()).toEqual({ count: 2, needsYou: 1 });
    const list = await r.agents.list();
    expect(list.find((a) => a.id === 'local_a')).toMatchObject({ unread: 1, level: 'fyi' });
    expect(list.find((a) => a.id === 'local_b')).toMatchObject({ unread: 1, level: 'needs-you', needsYou: 1 });
    await r.agents.read('local_a');
    expect(await r.agents.unread()).toEqual({ count: 1, needsYou: 1 });
  });
});

// @req FR:reactor/releases/engage.direct
describe('sending to an agent', () => {
  it('sends through the session tools, and never changes the mode of the target', async () => {
    const r = rig([s('local_a', 'Catalyst lead', { mode: 'default' })]);
    expect(await r.agents.send('local_a', 'status?')).toEqual({ state: 'sent' });
    expect(r.sent).toEqual([['local_a', 'status?']]);
    expect(await r.agents.status('local_a')).toMatchObject({ mode: 'default', presence: 'available' });
    expect(Object.keys(r.agents)).not.toContain('setMode');
  });
  it('queues a message while the target works, and sends it when the turn ends', async () => {
    const r = rig([s('local_a', 'Lead', { working: true, state: 'working' })]);
    expect(await r.agents.send('local_a', 'one')).toEqual({ state: 'queued' });
    expect(await r.agents.send('local_a', 'two')).toEqual({ state: 'queued' });
    expect(r.sent).toEqual([]);
    expect((await r.agents.status('local_a'))?.queued).toBe(2);
    r.sessions[0] = s('local_a', 'Lead');
    await r.agents.pump();
    expect(r.sent).toEqual([['local_a', 'one'], ['local_a', 'two']]);
  });
  it('refuses a session that is gone and an empty message, and makes no call when nothing waits', async () => {
    const r = rig([s('local_a', 'Lead')]);
    expect(await r.agents.send('zzz', 'hi')).toEqual({ state: 'gone' });
    expect(await r.agents.send('local_a', '  ')).toEqual({ state: 'empty' });
    const before = r.calls.list;
    await r.agents.pump();
    expect(r.calls.list).toBe(before);
  });
});

// @req FR:reactor/releases/engage.held
describe('a message held for approval', () => {
  it('raises one notice with Open in Claude Desktop when the session needs input after a send, and clears it when it does not, with no transcript read', async () => {
    const r = rig([s('local_a', 'Catalyst lead')]);
    const tools = r.agents;
    // The session needs input once the message arrives.
    const origin = r.sessions[0]!;
    r.sessions[0] = { ...origin, state: 'needs_input' };
    await tools.send('local_a', 'status?');
    await tools.send('local_a', 'again');
    expect(r.raised).toHaveLength(1);
    expect(r.raised[0]).toMatchObject({ id: 'agent-held:local_a', text: 'Lead is waiting for approval to read your message.', action: { label: 'Open in Claude Desktop', path: '/api/agents/local_a/desktop' } });
    expect(await tools.status('local_a')).toMatchObject({ held: { text: 'status?' }, needsInput: true });
    r.sessions[0] = { ...origin, state: 'working', working: true };
    await tools.pump();
    expect(r.cleared).toEqual(['agent-held:local_a']);
    expect((await tools.status('local_a'))?.held).toBeUndefined();
  });
  it('names the agent by its title when it has no role', async () => {
    const r = rig([s('local_a', 'Fix the tests', { state: 'needs_input' })]);
    await r.agents.send('local_a', 'hi');
    expect(r.raised[0]!.text).toBe('Fix the tests is waiting for approval to read your message.');
  });
});

// @req FR:reactor/releases/engage.desktop
describe('Open in Claude Desktop', () => {
  it('opens the deep link of the session, and only a Claude Desktop session link', async () => {
    const opened: string[] = [];
    const r = rig([s('local_a', 'Lead'), s('local_b', 'CTO', { link: 'https://evil.test/x' }), s('local_c', 'CIO', { link: undefined })], {}, { open: async (l) => { opened.push(l); return true; } });
    expect(await r.agents.openDesktop('local_a')).toEqual({ ok: true });
    expect(opened).toEqual([`${LINK}local_a`]);
    expect((await r.agents.openDesktop('local_b')).ok).toBe(false);
    expect((await r.agents.openDesktop('local_c')).ok).toBe(false);
    expect(opened).toHaveLength(1);
  });
  it('says so when Reactor has no way to open it', async () => {
    const r = rig([s('local_a', 'Lead')]);
    expect(await r.agents.openDesktop('local_a')).toMatchObject({ ok: false, message: expect.stringContaining('yourself') });
  });
});

// @req FR:reactor/releases/agents.list
describe('the agent routes', () => {
  it('serves the list, the role change, the unread count, a send, its status and the desktop link over HTTP', async () => {
    const { createAgentRoutes } = await import('../src/host/agents-routes');
    const { Readable } = await import('node:stream');
    const r = rig([s('local_a', 'Catalyst lead', { state: 'unread' })], { local_a: [{ at: '2026-12-24T09:10:00Z', kind: 'message', from: 'agent', text: 'done' }] }, { open: async () => true });
    const routes = createAgentRoutes(r.agents);
    const call = async (method: string, path: string, body?: unknown) => {
      const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { url: path, method }) as never;
      const out: { status?: number; text?: string } = {};
      const res = { writeHead: (c: number) => { out.status = c; }, end: (t?: string) => { out.text = t; } } as never;
      const handled = await routes.handle(req, res, path.split('?')[0]!);
      return { handled, status: out.status, json: out.text ? JSON.parse(out.text) : undefined };
    };
    expect((await call('GET', '/api/agents')).json).toMatchObject({ bridge: { available: true } });
    expect((await call('GET', '/api/agents')).json.agents[0]).toMatchObject({ id: 'local_a', role: 'lead', unread: 1, mode: 'unknown' });
    expect((await call('PUT', '/api/agents/local_a', { scopes: [{ kind: 'repo', name: 'acme/hub' }] })).json.scopes).toEqual([{ kind: 'repo', name: 'acme/hub' }]);
    expect((await call('GET', '/api/agents?scope=acme/hub')).json.agents).toHaveLength(1);
    expect((await call('GET', '/api/agents?scope=other')).json.agents).toHaveLength(0);
    expect((await call('GET', '/api/agents/unread')).json).toEqual({ count: 1, needsYou: 0 });
    expect((await call('POST', '/api/agents/read', { id: 'local_a' })).status).toBe(200);
    expect((await call('POST', '/api/agents/local_a/send', { text: 'hi' })).json).toEqual({ state: 'sent' });
    expect((await call('POST', '/api/agents/zzz/send', { text: 'hi' })).status).toBe(404);
    expect((await call('GET', '/api/agents/local_a/status')).json).toMatchObject({ presence: 'available', role: 'lead', status: 'done' });
    expect((await call('POST', '/api/agents/local_a/desktop')).status).toBe(200);
    expect((await call('POST', '/api/agents/open', {})).handled).toBe(false);
  });
});

// @req FR:reactor/releases/agents.list
describe('a host with no session tools', () => {
  it('answers an empty list with the reason in plain words', async () => {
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
    expect(await a.unread()).toEqual({ count: 1, needsYou: 0 });
    await a.send('local_rm', 'hello');
    expect(raised).toEqual(['Release manager is waiting for approval to read your message.']);
  });
});

// @req FR:reactor/releases/agents.role
// @req FR:reactor/releases/agents.bridge
describe('titles with a leading emoji, and the tools Reactor holds', () => {
  it('classifies a title that starts with an emoji, and does not mistake a task title for a lead', () => {
    expect(classifyRole('🟣 Allyte COS')).toBe('cos');
    expect(classifyRole('🏦 Release Manager')).toBe('release-manager');
    expect(classifyRole('🧬 Xe CoS')).toBe('cos');
    expect(classifyRole('Release calendar stale-action cleanup')).toBeUndefined();
  });
  it('holds tools to list, read events, and send: none sets a permission mode', () => {
    expect(Object.keys(noSessionTools).sort()).toEqual(['bridge', 'events', 'list', 'send']);
  });
});
