import { mkdtempSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { createDriver } from '../src/host/driver/driver';
import { createGovernor, parseLimits } from '../src/host/driver/governor';
import { createRegistry } from '../src/host/driver/registry';
import { createDriverRoutes } from '../src/host/driver/routes';
import type { Preflight } from '../src/host/driver/preflight';
import { createDispatcher } from '../src/host/dispatch';
import { startHost, type RunningHost } from '../src/host/serve';
import { createStore } from '../src/host/store';

let host: RunningHost | undefined;
afterEach(async () => { await host?.close(); host = undefined; });
const empty: QueueList = { v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows: [], stalled: 0, hidden: 0 };

const start = async (values: Record<string, string> = { 'queue.agent.auto': 'true' }, preflight?: () => Promise<Preflight>, saved?: unknown, signIn?: Parameters<typeof createDriverRoutes>[4]) => {
  const dir = mkdtempSync(join(tmpdir(), 'reactor-routes-'));
  if (saved) writeFileSync(join(dir, 'driver.json'), JSON.stringify(saved));
  const registry = createRegistry({ file: join(dir, 'runs.json') });
  const governor = createGovernor({ limits: () => parseLimits(values) });
  const load = { cpu: 1, mem: 1 };
  const driver = createDriver({ executors: [], dispatcher: createDispatcher({ file: join(dir, 'd.json') }), comments: { list: () => [], consume: () => undefined }, registry, governor, sampler: { machine: async () => ({ ...load }), tree: async () => new Map() }, values: () => values, file: join(dir, 'driver.json') });
  host = await startHost({ store: createStore({ read: async () => empty, ttlMs: 60_000, now: Date.now }), port: 0, extras: { driver: createDriverRoutes(driver, preflight, undefined, undefined, signIn) } });
  return { host, driver, registry, governor, load };
};
const url = (h: RunningHost, p: string) => `http://127.0.0.1:${h.port}${p}`;
const raw = (h: RunningHost, headers: Record<string, string>, path: string, method = 'GET') => new Promise<number>((ok) => { request({ host: '127.0.0.1', port: h.port, path, method, headers }, (res) => { res.resume(); ok(res.statusCode ?? 0); }).end(); });

describe('driver routes', () => {
  // @req FR:reactor/sweep-driver/switch.@http.get
  // @req FR:reactor/sweep-driver/$driver-view
  it('answers the switch, the state, and the capacity', async () => {
    const { host } = await start();
    const v = await (await fetch(url(host, '/api/driver'))).json();
    expect(v).toMatchObject({ enabled: true, state: 'running', capacity: { binding: expect.any(String), meters: expect.any(Array) } });
    expect(v.capacity.meters.map((m: { kind: string }) => m.kind)).toEqual(['sessions', 'servers', 'cpu', 'mem']);
  });
  // @req FR:reactor/sweep-driver/run.worktree.clean
  it('answers Clean up now on POST only, with one pass and no removal when no cleaner is set', async () => {
    const { host } = await start();
    expect((await fetch(url(host, '/api/driver/clean-worktrees'))).status).toBe(405);
    const r = await fetch(url(host, '/api/driver/clean-worktrees'), { method: 'POST' });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ worktrees: 0 });
  });
  // @req FR:reactor/sweep-driver/stop.all
  it('answers the report of Stop and save and of Force stop on POST only, and pauses the driver', async () => {
    const { host, driver } = await start();
    expect((await fetch(url(host, '/api/driver/stop-save'))).status).toBe(405);
    const save = await (await fetch(url(host, '/api/driver/stop-save'), { method: 'POST' })).json();
    expect(save).toEqual({ mode: 'save', results: [] });
    expect(driver.paused()).toBe(true);
    expect(await (await fetch(url(host, '/api/driver/force-stop'), { method: 'POST' })).json()).toEqual({ mode: 'force', results: [] });
  });
  // @req FR:reactor/sweep-driver/request.trail
  it('answers the requests of one PR with their trails, and refuses a bad key', async () => {
    const { host, driver } = await start();
    vi.spyOn(driver, 'requests').mockReturnValue([{ id: 'q1', kind: 'sweep', status: 'queued', at: 'x', trail: [{ at: 'x', state: 'requested' }] }]);
    expect(await (await fetch(url(host, '/api/driver/requests?key=o%2Fr%2312'))).json()).toMatchObject({ key: 'o/r#12', requests: [{ id: 'q1' }] });
    expect((await fetch(url(host, '/api/driver/requests?key=bad'))).status).toBe(400);
    expect((await fetch(url(host, '/api/driver/requests?key=o%2Fr%2312'), { method: 'POST' })).status).toBe(405);
  });
  // @req FR:reactor/sweep-driver/run.now.load
  it('starts the requests that wait for memory on POST only', async () => {
    const { host, driver } = await start();
    const spy = vi.spyOn(driver, 'startAnyway');
    expect((await fetch(url(host, '/api/driver/start-anyway'))).status).toBe(405);
    expect((await fetch(url(host, '/api/driver/start-anyway'), { method: 'POST' })).status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
  });
  // @req FR:reactor/sweep-driver/sweep.now
  it('runs a sweep now on POST only, and answers 200 while the driver is paused', async () => {
    const { host, driver } = await start();
    expect((await fetch(url(host, '/api/driver/sweep-now'))).status).toBe(405);
    const ok = await fetch(url(host, '/api/driver/sweep-now'), { method: 'POST' });
    expect(ok.status).toBe(200);
    driver.pause();
    expect((await fetch(url(host, '/api/driver/sweep-now'), { method: 'POST' })).status).toBe(200);
  });
  // @req FR:reactor/sweep-driver/status.details
  it('answers the details of a notice by its id, 404 when it is gone, and no other method', async () => {
    const { host, driver } = await start();
    const d = { id: 'status:o/r#2', at: '2026-12-17T10:00:00Z', kind: 'error' as const, text: 'Could not update o/r PR 2.', key: 'o/r#2', output: 'Error: x' };
    vi.spyOn(driver, 'noticeDetail').mockImplementation((id) => (id === d.id ? d : undefined));
    const res = await fetch(url(host, '/api/driver/notices/' + encodeURIComponent(d.id)));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(d);
    expect((await fetch(url(host, '/api/driver/notices/gone'))).status).toBe(404);
    const p = await fetch(url(host, '/api/driver/notices/' + encodeURIComponent(d.id)), { method: 'POST' });
    expect(p.status).toBe(405);
  });
  // @req FR:reactor/sweep-driver/run.stop.quit.actions
  it('passes the answer to a waiting quit to the shell, and refuses a bad action and a quit that does not wait', async () => {
    const { host, driver } = await start();
    const post = (b: unknown) => fetch(url(host, '/api/driver/quit'), { method: 'POST', body: JSON.stringify(b) });
    expect((await post({ action: 'now' })).status).toBe(409);
    const got: string[] = [];
    driver.onQuitAction = (a) => { got.push(a); };
    driver.setQuit({ stage: 'countdown', left: 7 });
    expect((await (await fetch(url(host, '/api/driver'))).json()).quit).toEqual({ stage: 'countdown', left: 7 });
    expect((await post({ action: 'snooze' })).status).toBe(200);
    expect((await post({ action: 'cancel' })).status).toBe(200);
    expect((await post({ action: 'now' })).status).toBe(200);
    expect((await post({ action: 'bogus' })).status).toBe(400);
    expect((await fetch(url(host, '/api/driver/quit'))).status).toBe(405);
    expect(got).toEqual(['snooze', 'cancel', 'now']);
    driver.setQuit(undefined);
    expect((await (await fetch(url(host, '/api/driver'))).json()).quit).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/switch.@http.pause
  it('pauses and resumes', async () => {
    const { host } = await start();
    expect((await (await fetch(url(host, '/api/driver/pause'), { method: 'POST' })).json()).state).toBe('paused');
    expect((await (await fetch(url(host, '/api/driver'))).json()).state).toBe('paused');
    expect((await (await fetch(url(host, '/api/driver/resume'), { method: 'POST' })).json()).state).toBe('running');
    expect((await fetch(url(host, '/api/driver/pause'))).status).toBe(405);
  });
  /**
   * A pause an older build saved, with no reason and no trip, still answers who paused and still resumes.
   * @req FR:reactor/sweep-driver/switch.state.who
   * @req FR:reactor/sweep-driver/breaker.resume
   */
  it('answers and resumes a pause an older build saved with no reason', async () => {
    const ok = async (): Promise<Preflight> => ({ ok: true, checks: [] });
    for (const saved of [{ paused: true }, { paused: true, why: '' }]) {
      const { host } = await start(undefined, ok, saved);
      const v = await (await fetch(url(host, '/api/driver'))).json();
      expect(v).toMatchObject({ state: 'paused', pausedBy: 'unknown' });
      const res = await fetch(url(host, '/api/driver/resume'), { method: 'POST' });
      expect(res.status).toBe(200);
      expect((await res.json()).state).toBe('running');
      await host.close();
    }
  });
  // @req FR:reactor/sweep-driver/signin.start
  it('starts the sign-in on POST /api/driver/sign-in, and on a resume that the sign-in blocks, and starts none for another cause', async () => {
    let n = 0;
    const signIn = { start: () => { n++; return { started: true }; }, running: () => false };
    const out = async (): Promise<Preflight> => ({ ok: false, checks: [{ id: 'auth', ok: false, signIn: 'expired', reason: 'Claude Code is not signed in.' }] });
    const { host } = await start(undefined, out, { paused: true }, signIn);
    const a = await fetch(url(host, '/api/driver/sign-in'), { method: 'POST' });
    expect(a.status).toBe(202);
    expect(n).toBe(1);
    const b = await fetch(url(host, '/api/driver/resume'), { method: 'POST' });
    expect(b.status).toBe(202);
    expect(n).toBe(2);
    expect((await fetch(url(host, '/api/driver/sign-in'))).status).toBe(405);
    await host.close();
    const limits = async (): Promise<Preflight> => ({ ok: false, checks: [{ id: 'limits', ok: false, reason: 'These limits are not valid: Max sessions.' }] });
    const h2 = await start(undefined, limits, { paused: true }, signIn);
    expect((await fetch(url(h2.host, '/api/driver/resume'), { method: 'POST' })).status).toBe(409);
    expect(n).toBe(2);
  });
  // @req FR:reactor/sweep-driver/registry.@http.list
  // @req FR:reactor/sweep-driver/registry.private.body
  it('lists the runs with no prompt or token field', async () => {
    const { host, registry } = await start();
    registry.start({ key: 'o/r#1', kind: 'sweep', backend: 'cli', request: 'q1' });
    const list = await (await fetch(url(host, '/api/runs'))).json();
    expect(list).toHaveLength(1);
    expect(Object.keys(list[0]).sort()).toEqual(['attempt', 'backend', 'id', 'key', 'kind', 'number', 'repo', 'request', 'servers', 'startedAt', 'status', 'when']);
    expect(JSON.stringify(list)).not.toMatch(/prompt|token/i);
  });
  // @req FR:reactor/sweep-driver/preflight.check.@http
  it('answers the preflight, and 405 on a write', async () => {
    const pf: Preflight = { ok: false, checks: [{ id: 'auth', ok: false, reason: 'Claude Code is not signed in.' }] };
    const { host } = await start(undefined, async () => pf);
    expect(await (await fetch(url(host, '/api/driver/preflight'))).json()).toEqual(pf);
    expect((await fetch(url(host, '/api/driver/preflight'), { method: 'POST' })).status).toBe(405);
  });
  // @req FR:reactor/sweep-driver/governor.hold.live
  it('samples again on each check, so Check again clears a wait that no longer applies', async () => {
    const pf: Preflight = { ok: true, checks: [] };
    const { host, driver, governor, load } = await start(undefined, async () => pf);
    load.mem = 95;
    for (let i = 0; i < 3; i++) await driver.sample();
    expect(driver.view().state).toBe('waiting');
    load.mem = 40;
    for (let i = 0; i < 2; i++) governor.push({ ...load });
    await fetch(url(host, '/api/driver/preflight'));
    expect(driver.view().state).toBe('running');
  });
  // @req FR:reactor/sweep-driver/breaker.resume
  it('refuses a resume while a required check fails, and resumes when they pass', async () => {
    let ok = false;
    const { host } = await start(undefined, async () => ({ ok, checks: [{ id: 'auth', ok, reason: 'Claude Code is not signed in.' }] }));
    await fetch(url(host, '/api/driver/pause'), { method: 'POST' });
    const res = await fetch(url(host, '/api/driver/resume'), { method: 'POST' });
    expect(res.status).toBe(409);
    expect((await res.json()).message).toContain('not signed in');
    ok = true;
    expect((await (await fetch(url(host, '/api/driver/resume'), { method: 'POST' })).json()).state).toBe('running');
  });
  // @req FR:reactor/sweep-driver/breaker.resume.guard
  it('refuses a resume while the driver is not paused, so a second resume changes nothing', async () => {
    const { host, driver } = await start();
    const none = await fetch(url(host, '/api/driver/resume'), { method: 'POST' });
    expect(none.status).toBe(409);
    expect((await none.json()).message).toContain('not paused');
    driver.pause();
    expect((await fetch(url(host, '/api/driver/resume'), { method: 'POST' })).status).toBe(200);
    expect((await fetch(url(host, '/api/driver/resume'), { method: 'POST' })).status).toBe(409);
    expect((await (await fetch(url(host, '/api/driver'))).json()).state).toBe('running');
  });
  // @req FR:reactor/sweep-driver/breaker.resume
  it('keeps the driver paused when the preflight still fails', async () => {
    const { host, driver } = await start(undefined, async () => ({ ok: false, checks: [{ id: 'auth', ok: false, reason: 'Claude Code is not signed in.' }] }));
    driver.pause();
    const res = await fetch(url(host, '/api/driver/resume'), { method: 'POST' });
    expect(res.status).toBe(409);
    expect(driver.paused()).toBe(true);
    expect((await (await fetch(url(host, '/api/driver'))).json()).state).toBe('paused');
  });
  // @req FR:reactor/sweep-driver/monitor.clear.@http
  it('clears the failed runs and answers the count', async () => {
    const { host, registry } = await start();
    registry.finish(registry.start({ key: 'o/r#1', kind: 'sweep', backend: 'cli' }).id, 'failed', { error: 'x' });
    registry.finish(registry.start({ key: 'o/r#2', kind: 'sweep', backend: 'cli' }).id, 'done');
    expect(await (await fetch(url(host, '/api/runs/clear-failed'), { method: 'POST' })).json()).toEqual({ cleared: 1 });
    expect(await (await fetch(url(host, '/api/runs'))).json()).toHaveLength(1);
    expect((await fetch(url(host, '/api/runs/clear-failed'))).status).toBe(405);
  });
  /**
   * @req FR:reactor/sweep-driver/governor.top.@http
   * @req FR:reactor/sweep-driver/ai.view
   */
  it('answers the usage on request, and aiActions in the view', async () => {
    const { host } = await start();
    expect(await (await fetch(url(host, '/api/driver/usage'))).json()).toMatchObject({ ok: false });
    expect((await fetch(url(host, '/api/driver/usage'), { method: 'POST' })).status).toBe(405);
    expect((await (await fetch(url(host, '/api/driver'))).json()).aiActions).toEqual({ ready: true });
  });
  // @req FR:reactor/sweep-driver/run.session.early
  it('lists the session of a run, running or not, with no working folder', async () => {
    const { host, registry } = await start();
    const a = registry.start({ key: 'o/r#1', kind: 'review', backend: 'cli' });
    registry.update(a.id, { sessionId: 'sess-1234567', cwd: '/home/me/wt/x' });
    registry.start({ key: 'o/r#2', kind: 'review', backend: 'cli' });
    const list = (await (await fetch(url(host, '/api/runs'))).json()) as Array<Record<string, unknown>>;
    expect(list.find((r) => r.id === a.id)).toMatchObject({ sessionId: 'sess-1234567', status: 'starting' });
    expect(list.find((r) => r.id === a.id)).not.toHaveProperty('cwd');
    expect(list.find((r) => r.key === 'o/r#2')).not.toHaveProperty('sessionId');
  });
  // @req FR:reactor/sweep-driver/snapshot.log
  it('answers the queue on POST and refuses another method', async () => {
    const { host } = await start();
    const r = await fetch(url(host, '/api/driver/snapshot'), { method: 'POST' });
    expect(await r.json()).toMatchObject({ counts: { running: 0, queuedRequests: 0 }, items: [], sweepActive: [] });
    expect((await fetch(url(host, '/api/driver/snapshot'))).status).toBe(405);
  });
  // @req FR:reactor/sweep-driver/talk.desktop
  it('opens the session of a run in Claude Desktop on POST with a run id, and says why when it cannot', async () => {
    const { host, driver } = await start();
    const asked: string[] = [];
    driver.desktop = async (id) => { asked.push(id); return id === 'r1' ? { ok: true, restored: true } : { ok: false, status: 409, message: 'This run has no saved session to open yet.' }; };
    const post = (b: unknown) => fetch(url(host, '/api/driver/desktop'), { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } });
    expect(await (await post({ runId: 'r1' })).json()).toEqual({ ok: true, restored: true });
    const no = await post({ runId: 'r2' });
    expect([no.status, await no.json()]).toEqual([409, { message: 'This run has no saved session to open yet.' }]);
    expect((await post({})).status).toBe(400);
    expect((await fetch(url(host, '/api/driver/desktop'))).status).toBe(405);
    expect(asked).toEqual(['r1', 'r2']);
  });
  // @req FR:reactor/sweep-driver/governor.top.count
  it('ranks the number of groups the page asks for, from 1 to 10, and 3 otherwise', async () => {
    const asked: Array<number | undefined> = [];
    const { host, driver } = await start();
    driver.usage = async (top) => { asked.push(top); return { ok: false, mem: [], cpu: [], servers: { reactor: 0, other: 0 }, sessions: { reactor: 0, other: 0 } }; };
    for (const q of ['', '?top=7', '?top=5', '?top=99', '?top=x']) await fetch(url(host, `/api/driver/usage${q}`));
    expect(asked).toEqual([undefined, 7, 5, 99, undefined]);
  });
  // @req FR:reactor/sweep-driver/registry.@http.stop
  it('stops one run, and answers 404 for an unknown one', async () => {
    const { host } = await start();
    expect((await fetch(url(host, '/api/runs/nope/cancel'), { method: 'POST' })).status).toBe(404);
    expect((await fetch(url(host, '/api/runs/nope/cancel'))).status).toBe(405);
  });
  // @req FR:reactor/sweep-driver/registry.@http.events
  it('streams a change signal when a run changes', async () => {
    const { host, registry } = await start();
    const ac = new AbortController();
    const res = await fetch(url(host, '/api/runs/events'), { signal: ac.signal });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain(': ready');
    registry.start({ key: 'o/r#1', kind: 'sweep', backend: 'cli' });
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('event: change');
    ac.abort();
  });
  // @req FR:reactor/sweep-driver/registry.private
  it('refuses a request from another origin', async () => {
    const { host } = await start();
    for (const p of ['/api/driver', '/api/runs', '/api/runs/events']) expect(await raw(host, { host: 'evil.test' }, p)).toBe(403);
    expect(await raw(host, { host: `127.0.0.1:${host.port}`, origin: 'http://evil.test' }, '/api/driver/pause', 'POST')).toBe(403);
  });
});
