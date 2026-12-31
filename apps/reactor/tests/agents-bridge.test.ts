import { describe, expect, it } from 'vitest';
import { bridgeEnv, createDesktopBridge, desktopAvailable } from '../src/host/agents-bridge';

// @req FR:reactor/releases/agents.bridge
describe('the Desktop bridge', () => {
  const DESK = { CLAUDE_CODE_HOST_SESSION_ID: 'local_x', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_AGENT_SDK_MCP_NO_PREFIX: '1', PATH: '/bin', HOME: '/h', GH_TOKEN: 'g', GITHUB_TOKEN: 'g2', ANTHROPIC_API_KEY: 'k', ANTHROPIC_AUTH_TOKEN: 't', NPM_TOKEN: 'n', OTHER: 'x' };
  const rig = (o: { env?: NodeJS.ProcessEnv; values?: Record<string, string>; answers?: { code: number; out: string }[] } = {}) => {
    let at = 0;
    const calls: { cmd: string; args: string[]; env: NodeJS.ProcessEnv }[] = [];
    const answers = o.answers ?? [];
    const exec = async (cmd: string, args: string[], x: { env: NodeJS.ProcessEnv; timeout: number }) => { calls.push({ cmd, args, env: x.env }); return answers.shift() ?? { code: 1, out: '' }; };
    const logs: { event: string; fields: Record<string, unknown> }[] = [];
    const tools = createDesktopBridge({ env: o.env ?? DESK, exec, now: () => at, values: () => o.values ?? {}, log: (event, fields) => logs.push({ event, fields }) });
    return { tools, calls, logs, tick: (ms: number) => { at += ms; } };
  };
  const wrap = (result: unknown) => ({ code: 0, out: JSON.stringify({ result: typeof result === 'string' ? result : JSON.stringify(result), is_error: false }) });

  // @req FR:reactor/releases/agents.bridge.state
  it('is available only when Claude Desktop started Reactor, with no AI call to find out', () => {
    expect(desktopAvailable(DESK)).toBe(true);
    expect(desktopAvailable({ PATH: '/bin' })).toBe(false);
    const r = rig({ env: { PATH: '/bin' } });
    expect(r.tools.bridge()).toEqual({ available: false, reason: 'Open Reactor from Claude Desktop to list its sessions.' });
    expect(r.calls).toEqual([]);
  });
  // @req FR:reactor/releases/agents.bridge.setting
  it('is off when the owner turns agents.desktopBridge off', () => {
    expect(rig({ values: { 'agents.desktopBridge': 'false' } }).tools.bridge()).toEqual({ available: false, reason: 'The Claude Desktop link is off. Turn it on in Settings.' });
  });
  // @req FR:reactor/releases/agents.bridge
  it('passes the Claude Code variables on, and never a GitHub, registry or Anthropic key', () => {
    const e = bridgeEnv(DESK);
    expect(e).toMatchObject({ CLAUDE_CODE_HOST_SESSION_ID: 'local_x', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_AGENT_SDK_MCP_NO_PREFIX: '1', PATH: '/bin', HOME: '/h' });
    for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'NPM_TOKEN', 'OTHER']) expect(e[k], k).toBeUndefined();
  });
  it('lists sessions with one lean call limited to the session tools, reads the real row shape, and caches the answer for 60 seconds', async () => {
    const row = { sessionId: 'local_a', title: 'Catalyst lead', label: 'x', cwd: '/w/catalyst', isArchived: false, isRunning: true, state: 'working', live: true, pid: 4, prNumber: 7, prState: 'open', lastActivityAt: '2026-12-24T09:00:00Z', group: { id: 'g', name: 'Release v16' }, pinned: false, link: 'claude://claude.ai/epitaxy/local_a', permissionMode: 'default' };
    const other = { sessionId: 'local_b', title: 'CTO', cwd: '/w/hub', isArchived: false, isRunning: false, state: 'needs_input', live: true, group: null, link: 'claude://claude.ai/epitaxy/local_b' };
    const r = rig({ answers: [wrap({ sessions: [row, other, { ...row, sessionId: 'local_z', isArchived: true }] }), wrap([]), wrap([])] });
    const first = await r.tools.list();
    expect(first).toEqual([
      { id: 'local_a', title: 'Catalyst lead', folder: 'catalyst', lastActivity: '2026-12-24T09:00:00Z', working: true, mode: 'default', state: 'working', live: true, link: 'claude://claude.ai/epitaxy/local_a', cwd: '/w/catalyst', prNumber: 7, group: 'Release v16' },
      { id: 'local_b', title: 'CTO', folder: 'hub', working: false, state: 'needs_input', live: true, link: 'claude://claude.ai/epitaxy/local_b', cwd: '/w/hub' },
    ]);
    // A session Reactor did not start has no permissionMode, and none is made up.
    expect(first[1]!.mode).toBeUndefined();
    expect(r.calls).toHaveLength(1);
    const a = r.calls[0]!.args;
    expect(a).toEqual(expect.arrayContaining(['-p', '--output-format', 'json', '--model', 'haiku', '--max-turns', '3']));
    expect(a[a.indexOf('--allowedTools') + 1]).toBe('mcp__ccd_session_mgmt__list_sessions,mcp__ccd_session_mgmt__get_session,mcp__ccd_session_mgmt__list_events,mcp__ccd_session_mgmt__send_message');
    await r.tools.list();
    expect(r.calls).toHaveLength(1);
    expect(await r.tools.list({ fresh: true })).toEqual([]);
    expect(r.calls).toHaveLength(2);
    r.tick(61_000);
    await r.tools.list();
    expect(r.calls).toHaveLength(3);
  });
  it('reads events and sends a message, with the id and the text in the prompt and never in the log text', async () => {
    const r = rig({ answers: [wrap('```json\n{"events":[{"timestamp":"2026-12-24T09:10:00Z","role":"assistant","text":"done"},{"timestamp":"2026-12-24T09:11:00Z","type":"permission_request","text":"Read message"},{"timestamp":"2026-12-24T09:12:00Z","type":"message_delivered"}]}\n```'), wrap({ ok: true })] });
    expect(await r.tools.events('a')).toEqual([
      { at: '2026-12-24T09:10:00Z', kind: 'message', from: 'agent', text: 'done' }, { at: '2026-12-24T09:11:00Z', kind: 'held', text: 'Read message' }, { at: '2026-12-24T09:12:00Z', kind: 'read' },
    ]);
    await r.tools.send('a', 'status?');
    expect(r.calls[1]!.args.join(' ')).toContain('mcp__ccd_session_mgmt__send_message');
    expect(r.calls[1]!.args.join(' ')).toContain('status?');
  });
  it('throws when a send answers an error, and opens a breaker after 3 failed calls, then tries again after 10 minutes', async () => {
    const r = rig({ answers: [{ code: 1, out: '' }, { code: 0, out: 'not json' }, { code: 0, out: JSON.stringify({ result: 'x', is_error: true }) }, wrap([])] });
    for (let i = 0; i < 3; i++) await expect(r.tools.list()).rejects.toThrow();
    expect(r.tools.bridge()).toMatchObject({ available: false });
    expect(r.tools.bridge().reason).toContain('paused');
    await expect(r.tools.list()).rejects.toThrow('paused');
    expect(r.calls).toHaveLength(3);
    r.tick(11 * 60_000);
    expect(await r.tools.list()).toEqual([]);
    expect(r.tools.bridge().available).toBe(true);
  });
  it('stops at 120 calls an hour', async () => {
    const r = rig({ answers: Array.from({ length: 130 }, () => wrap({ ok: true })) });
    for (let i = 0; i < 120; i++) await r.tools.send('a', `m${i}`);
    await expect(r.tools.send('a', 'more')).rejects.toThrow('limit');
    r.tick(61 * 60_000);
    await expect(r.tools.send('a', 'again')).resolves.toBeUndefined();
  });
  // @req FR:reactor/releases/agents.bridge.unavailable
  it('treats NOT AVAILABLE as a standing fact: one probe, no breaker text, no probe again until the owner asks after 10 minutes', async () => {
    const r = rig({ answers: [wrap('NOT AVAILABLE'), wrap('NOT AVAILABLE')] });
    await expect(r.tools.list()).rejects.toThrow('Claude Desktop session tools are not reachable from Reactor.');
    expect(r.tools.bridge()).toEqual({ available: false, reason: 'Claude Desktop session tools are not reachable from Reactor.' });
    for (let n = 0; n < 6; n++) await expect(r.tools.list({ fresh: true })).rejects.toThrow('not reachable');
    r.tick(60 * 60_000);
    expect(r.tools.bridge().reason).not.toMatch(/paused/);
    expect(r.calls).toHaveLength(1);
    await expect(r.tools.send('a', 'hi')).rejects.toThrow('not reachable');
    expect(r.calls).toHaveLength(1);
    await expect(r.tools.list({ fresh: true })).rejects.toThrow('not reachable');
    expect(r.calls).toHaveLength(2);
  });
  // @req FR:reactor/releases/agents.bridge.unavailable
  it('says what failed when calls fail, pauses after three, and logs each outcome with no prompt or id', async () => {
    const r = rig({ answers: [{ code: 1, out: '' }, { code: 1, out: '' }, { code: 1, out: '' }] });
    for (let n = 0; n < 3; n++) await expect(r.tools.events('secret-id')).rejects.toThrow('exited with code 1');
    expect(r.tools.bridge().reason).toBe('The Claude Desktop link is paused: the last call exited with code 1. It tries again in 10 min.');
    expect(r.logs.map((l) => [l.event, l.fields.tool, l.fields.outcome, l.fields.reason])).toEqual(Array(3).fill(['bridge.call', 'list_events', 'failed', 'exited with code 1']));
    expect(JSON.stringify(r.logs)).not.toContain('secret-id');
    const ok = rig({ answers: [wrap([])] });
    await ok.tools.list();
    expect(ok.logs).toMatchObject([{ event: 'bridge.call', fields: { tool: 'list_sessions', outcome: 'ok' } }]);
  });
});
