import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createDispatcher } from '../src/host/dispatch';
import { createDriver, promptId, RECHECK_MS, type Clock } from '../src/host/driver/driver';
import type { Outcome, RunContext, SetupNeed, SweepExecutor, Work } from '../src/host/driver/executor';
import { RUN_IN_COLLECTIONS, RUN_IN_PRS, RUN_IN_REPOS, runInFor } from '../src/host/driver/executor-cloud';
import { createGovernor, parseLimits } from '../src/host/driver/governor';
import type { Preflight } from '../src/host/driver/preflight';
import { choicePatch } from '../src/host/driver/prompts';
import { createRegistry } from '../src/host/driver/registry';
import { createDriverRoutes } from '../src/host/driver/routes';

/** A clock that moves only when a test moves it. */
let nowMs = 0;
const stillClock: Clock = { now: () => nowMs, every: () => () => undefined, after: () => () => undefined };
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };

/** An executor whose runs end when the test says. No agent starts. */
function held(name: string, place: 'cloud' | 'local', can: (w: Work) => boolean, setup?: (w: Work) => SetupNeed | undefined) {
  const started: { work: Work; ctx: RunContext; finish: (o: Outcome) => void }[] = [];
  const ex: SweepExecutor = {
    name, place, canRun: can, ...(setup ? { setup } : {}),
    run: (w, ctx) => new Promise<Outcome>((ok) => { started.push({ work: w, ctx, finish: ok }); ctx.spawned({ backend: name }); }),
  };
  return { ex, started };
}

/** A driver with a cloud executor that follows the place settings, and an executor of this Mac. */
function rig(o: { values?: Record<string, string>; check?: Preflight } = {}) {
  nowMs = 0;
  const dir = mkdtempSync(join(tmpdir(), 'reactor-block-'));
  let n = 0;
  const values: Record<string, string> = { 'queue.agent.auto': 'true', 'queue.agent.maxSessions': '3', 'queue.collections': 'Work=c', [RUN_IN_REPOS]: 'c/r=cloud', ...(o.values ?? {}) };
  const missing: string[] = ['Trust the folder', 'Check cloud'];
  const dispatcher = createDispatcher({ file: join(dir, 'd.json'), now: () => new Date(Date.UTC(2026, 11, 17, 10, 0, n++)), id: () => `q${n}` });
  const registry = createRegistry({ file: join(dir, 'runs.json'), id: () => `run${++n}` });
  const cloud = held('cloud', 'cloud', (w) => (w.runIn ?? runInFor(values, w.key.split('#')[0]!, w.key)) === 'cloud', (w) => (missing.length ? { repo: w.key.split('#')[0]!, missing: [...missing] } : undefined));
  const local = held('ui', 'local', () => true);
  const logs: string[] = [];
  const driver = createDriver({
    executors: [cloud.ex, local.ex], dispatcher, comments: { list: () => [], consume: () => undefined }, registry,
    governor: createGovernor({ limits: () => parseLimits(values) }), sampler: { machine: async () => ({ cpu: 1, mem: 1 }), tree: async () => new Map() },
    values: () => values, clock: stillClock, file: join(dir, 'driver.json'), log: (e) => logs.push(e), collectionOf: (repo) => (repo.startsWith('c/') ? 'Work' : ''),
    ...(o.check ? { check: () => o.check } : {}),
  });
  const queue = (key: string) => dispatcher.dispatch({ key, kind: 'review', repoClass: 'catalyst', command: '/c review' });
  const routes = createDriverRoutes(driver, undefined, undefined, { values: () => values, put: (p) => Object.assign(values, p) });
  return { driver, registry, dispatcher, cloud, local, queue, values, missing, routes, logs };
}

/** Calls one route with a JSON body, and answers the status and the body. */
async function call(routes: ReturnType<typeof createDriverRoutes>, path: string, body?: unknown) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]) as unknown as IncomingMessage;
  Object.assign(req, { method: 'POST', url: path });
  let status = 0;
  let text = '';
  const res = { writeHead: (s: number) => { status = s; }, end: (t: string) => { text = t; } } as unknown as ServerResponse;
  await routes.handle(req, res, path);
  return { status, body: JSON.parse(text || '{}') as Record<string, unknown> };
}

describe('work whose cloud setup is not done', () => {
  // @req FR:reactor/sweep-driver/cloud.hold
  // @req FR:reactor/sweep-driver/cloud.hold.choices
  // @req FR:reactor/sweep-driver/block.notice
  // @req FR:reactor/sweep-driver/block.flag
  // @req FR:reactor/sweep-driver/block.notice.names
  it('starts no run, keeps the request queued, and raises one prompt for the repo with what is missing, by the friendly name of the repo', async () => {
    const r = rig({ values: { 'queue.names': 'c/r=Core API' } });
    r.queue('c/r#1');
    r.queue('c/r#2');
    r.queue('l/r#3');
    await r.driver.tick();
    expect(r.cloud.started).toHaveLength(0);
    expect(r.local.started.map((s) => s.work.key)).toEqual(['l/r#3']);
    expect(r.dispatcher.list().filter((q) => q.key.startsWith('c/')).map((q) => q.status)).toEqual(['queued', 'queued']);
    const v = r.driver.view();
    expect(v.state).toBe('running');
    expect(v.prompts).toEqual([{
      id: 'setup:c/r', at: expect.any(String), kind: 'cloud-setup', repo: 'c/r', collection: 'Work', keys: ['c/r#1', 'c/r#2'],
      text: 'Core API needs cloud setup. Steps left: Trust the folder, Check cloud. 2 PRs are waiting.', missing: ['Trust the folder', 'Check cloud'],
      choices: [
        { id: 'setup', label: 'Set up now' }, { id: 'local-pr', label: 'Run this PR on this computer' }, { id: 'local-repo', label: 'Run Core API on this computer' },
        { id: 'local-collection', label: 'Run Work on this computer' }, { id: 'local-all', label: 'Run all repos on this computer' },
      ],
    }]);
    expect(v.notices).toContainEqual(expect.objectContaining({ id: 'setup:c/r', kind: 'error', action: { label: 'Set up', path: '/api/driver/prompts/setup%3Ac%2Fr' } }));
    expect(v.blocked).toEqual({ reason: 'Core API needs cloud setup. Steps left: Trust the folder, Check cloud. 2 PRs are waiting.', notice: 'setup:c/r' });
  });

  // @req FR:reactor/sweep-driver/cloud.hold.clear
  // @req FR:reactor/sweep-driver/block.flag.clear
  it('starts the held work once the repo is ready, and drops the prompt and the flag', async () => {
    const r = rig();
    r.queue('c/r#1');
    await r.driver.tick();
    expect(r.driver.view().prompts).toHaveLength(1);
    r.missing.length = 0;
    await r.driver.tick();
    expect(r.cloud.started.map((s) => s.work.key)).toEqual(['c/r#1']);
    const v = r.driver.view();
    expect(v.prompts).toBeUndefined();
    expect(v.blocked).toBeUndefined();
    expect(v.notices).toBeUndefined();
  });

  // @req FR:reactor/sweep-driver/cloud.hold.@http
  // @req FR:reactor/sweep-driver/cloud.hold.choices
  it('runs the held work on this Mac after a place choice, and marks Set up now as started', async () => {
    const r = rig();
    r.queue('c/r#1');
    r.queue('c/r#2');
    await r.driver.tick();
    const path = `/api/driver/prompts/${encodeURIComponent(promptId('c/r'))}`;
    expect(await call(r.routes, path)).toMatchObject({ status: 200, body: { open: 'cloud-setup', repo: 'c/r' } });
    expect(r.driver.view().prompts![0]!.started).toBe(true);
    expect((await call(r.routes, path, { choice: 'mars' })).status).toBe(400);
    expect(await call(r.routes, path, { choice: 'local-pr', key: 'c/r#1' })).toMatchObject({ status: 200 });
    expect(r.values[RUN_IN_PRS]).toBe('c/r#1=local');
    await flush();
    await r.driver.tick();
    expect(r.local.started.map((s) => s.work.key)).toEqual(['c/r#1']);
    expect(r.cloud.started).toHaveLength(0);
    // The other PR still waits, with its prompt.
    expect(r.driver.view().prompts![0]!.keys).toEqual(['c/r#2']);
    expect(await call(r.routes, path, { choice: 'local-repo' })).toMatchObject({ status: 200 });
    await flush();
    await r.driver.tick();
    expect(r.local.started.map((s) => s.work.key)).toEqual(['c/r#1', 'c/r#2']);
    expect(r.driver.view().prompts).toBeUndefined();
    expect((await call(r.routes, path, { choice: 'local-all' })).status).toBe(404);
  });

  // @req FR:reactor/sweep-driver/cloud.hold.start
  // @req FR:reactor/sweep-driver/cloud.hold.breaker
  it('puts a run whose start found a setup need back in the queue, with no try and no pause', async () => {
    const r = rig({ values: { 'queue.agent.maxRetries': '1' } });
    r.missing.length = 0;
    r.queue('c/r#1');
    await r.driver.tick();
    r.missing.push('Trust the folder');
    r.cloud.started[0]!.finish({ status: 'failed', error: 'Folder not trusted yet.', noRetry: true, setup: { repo: 'c/r', missing: ['Trust the folder'] } });
    await flush();
    expect(r.registry.list()[0]).toMatchObject({ status: 'cancelled', error: 'c / r needs cloud setup. Steps left: Trust the folder.' });
    expect(r.dispatcher.list()[0]!.status).toBe('queued');
    const v = r.driver.view();
    expect(v.state).toBe('running');
    expect(v.prompts?.[0]?.keys).toEqual(['c/r#1']);
    r.missing.length = 0;
    await r.driver.tick();
    expect(r.cloud.started).toHaveLength(2);
    expect(r.cloud.started[1]!.ctx.runId).not.toBe(r.cloud.started[0]!.ctx.runId);
  });
});

describe('choices of a setup prompt', () => {
  const p = { repo: 'c/r', collection: 'Work', keys: ['c/r#1', 'c/r#2'] };
  // @req FR:reactor/sweep-driver/cloud.hold.choices
  it('saves the narrowest setting, and drops the cloud entries under a wider one', () => {
    expect(choicePatch({}, p, 'setup')).toBeUndefined();
    expect(choicePatch({}, p, 'local-pr')).toEqual({ [RUN_IN_PRS]: 'c/r#1=local;c/r#2=local' });
    expect(choicePatch({ [RUN_IN_PRS]: 'x/y#1=cloud' }, p, 'local-pr', 'C/R#2')).toEqual({ [RUN_IN_PRS]: 'x/y#1=cloud;C/R#2=local' });
    expect(choicePatch({ [RUN_IN_REPOS]: 'c/r=cloud', [RUN_IN_PRS]: 'c/r#9=cloud;x/y#1=cloud' }, p, 'local-repo')).toEqual({ [RUN_IN_REPOS]: 'c/r=local', [RUN_IN_PRS]: 'x/y#1=cloud' });
    expect(choicePatch({ [RUN_IN_REPOS]: 'c/r=cloud;z/z=cloud' }, p, 'local-collection')).toEqual({ [RUN_IN_COLLECTIONS]: 'Work=local', [RUN_IN_REPOS]: 'z/z=cloud', [RUN_IN_PRS]: '' });
    expect(choicePatch({ 'queue.agent.runIn': 'cloud', [RUN_IN_REPOS]: 'c/r=cloud;k/k=local', [RUN_IN_COLLECTIONS]: 'Work=cloud' }, p, 'local-all')).toEqual({ 'queue.agent.runIn': 'local', [RUN_IN_REPOS]: 'k/k=local', [RUN_IN_COLLECTIONS]: '', [RUN_IN_PRS]: '' });
    expect(choicePatch({}, { ...p, collection: '' }, 'local-collection')).toBeUndefined();
    // Each choice ends with the PR on this Mac.
    for (const c of ['local-pr', 'local-repo', 'local-collection', 'local-all'] as const) {
      const v = { 'queue.collections': 'Work=c', [RUN_IN_REPOS]: 'c/r=cloud', [RUN_IN_COLLECTIONS]: 'Work=cloud', [RUN_IN_PRS]: 'c/r#1=cloud' };
      expect(runInFor({ ...v, ...choicePatch(v, p, c) }, 'c/r', 'c/r#1')).toBe('local');
    }
  });
});

describe('a cloud run that stops or has no result', () => {
  // @req FR:reactor/sweep-driver/cloud.track.blocked
  // @req FR:reactor/sweep-driver/cloud.local
  // @req FR:reactor/sweep-driver/cloud.local.breaker
  // @req FR:reactor/sweep-driver/block.notice.action
  it('offers Run locally in a notice, does not pause, and queues the action on this Mac only when the owner asks', async () => {
    const r = rig({ values: { 'queue.agent.maxRetries': '1' } });
    r.missing.length = 0;
    r.queue('c/r#1');
    await r.driver.tick();
    const runId = r.cloud.started[0]!.ctx.runId!;
    r.cloud.started[0]!.finish({ status: 'failed', error: 'The cloud session is blocked: The tests need a secret.', noRetry: true, offerLocal: true });
    await flush();
    const v = r.driver.view();
    expect(v.state).toBe('running');
    expect(v.notices).toEqual([expect.objectContaining({ id: `local:${runId}`, kind: 'error', text: 'c / r 1: Cloud run stopped.', details: expect.objectContaining({ cause: expect.stringContaining('The tests need a secret') }), action: { label: 'Run on this computer', path: `/api/runs/${runId}/local` } })]);
    // The offer is a choice, not a cause that blocks Auto-sweep.
    expect(v.blocked).toBeUndefined();
    // Nothing runs on this Mac by itself.
    await r.driver.tick();
    expect(r.local.started).toHaveLength(0);
    const out = await call(r.routes, `/api/runs/${runId}/local`);
    expect(out).toMatchObject({ status: 200, body: { request: { key: 'c/r#1', kind: 'review', command: '/c review', runIn: 'local', status: 'queued' } } });
    await flush();
    expect(r.local.started.map((s) => s.work)).toEqual([expect.objectContaining({ key: 'c/r#1', runIn: 'local' })]);
    expect(r.driver.view().notices).toBeUndefined();
    expect((await call(r.routes, `/api/runs/${runId}/local`)).status).toBe(404);
  });
});

describe('causes that block runs', () => {
  // @req FR:reactor/sweep-driver/breaker.notice
  // @req FR:reactor/sweep-driver/block.notice
  // @req FR:reactor/sweep-driver/block.flag
  // @req FR:reactor/sweep-driver/block.flag.clear
  it('raises a notice and the flag while a systemic cause holds runs, and clears both when a run ends well', async () => {
    nowMs = 0;
    const r = rig({ values: { 'queue.agent.maxRetries': '0', [RUN_IN_REPOS]: '' } });
    r.queue('l/r#1');
    await r.driver.tick();
    r.local.started[0]!.finish({ status: 'failed', error: 'npm error code ENOTFOUND' });
    await flush();
    const v = r.driver.view();
    expect(v.state).toBe('waiting');
    expect(v.notices).toEqual([expect.objectContaining({ id: 'network', kind: 'info', persistent: true, text: 'No network. Reactor tries again when it is back.', details: expect.objectContaining({ cause: 'npm error code ENOTFOUND' }) })]);
    expect(v.blocked).toEqual({ reason: 'No network. Reactor tries again when it is back.', notice: 'network' });
    nowMs += RECHECK_MS;
    await r.driver.tick();
    await flush();
    r.local.started[1]!.finish({ status: 'done' });
    await flush();
    expect(r.driver.view().blocked).toBeUndefined();
    expect(r.driver.view().notices).toBeUndefined();
    // A pause by the owner is no failure.
    r.driver.pause();
    expect(r.driver.view().blocked).toBeUndefined();
  });

  // @req FR:reactor/sweep-driver/block.notice
  // @req FR:reactor/sweep-driver/block.flag
  it('raises a notice and the flag while a required check fails', () => {
    const r = rig({ check: { ok: false, checks: [{ id: 'auth', ok: false, reason: 'Sign in to Claude Code (`claude auth login`).' }] } });
    const v = r.driver.view();
    // A failed sign-in is one Sign in notice that starts the sign-in. @req FR:reactor/sweep-driver/signin.notice
    expect(v.notices).toEqual([expect.objectContaining({ id: 'signin', kind: 'error', text: expect.stringContaining('Sign in to Claude Code'), action: { label: 'Sign in', path: '/api/driver/sign-in' } })]);
    expect(v.blocked).toMatchObject({ notice: 'signin' });
    // Another failed check keeps its own notice.
    const o = rig({ check: { ok: false, checks: [{ id: 'limits', ok: false, reason: 'Bad limits.' }] } }).driver.view();
    expect(o.notices).toEqual([expect.objectContaining({ id: 'check', text: 'AI actions are off. Open Setup to fix it.', details: expect.objectContaining({ explain: 'AI actions are off. Bad limits.' }), action: { label: 'Open setup', open: 'auto-setup' } })]);
  });
});

describe('notices whose cause cleared', () => {
  const resolvedOf = (r: ReturnType<typeof rig>, id: string) => r.driver.view().resolved?.find((n) => n.id === id);
  // @req FR:reactor/sweep-driver/block.resolve
  // @req FR:reactor/sweep-driver/block.resolve.outcome
  it('marks the prompt notice resolved as Cloud set up when the setup the owner started completes', async () => {
    const r = rig();
    r.queue('c/r#1');
    await r.driver.tick();
    const id = promptId('c/r');
    expect(r.driver.view().notices?.map((n) => n.id)).toEqual([id]);
    await call(r.routes, `/api/driver/prompts/${encodeURIComponent(id)}`);
    r.missing.length = 0;
    await r.driver.tick();
    const v = r.driver.view();
    expect(v.notices).toBeUndefined();
    expect(v.blocked).toBeUndefined();
    const n = resolvedOf(r, id)!;
    expect(n.resolved).toEqual({ at: new Date(0).toISOString(), outcome: 'Cloud set up' });
    // A resolved notice offers no action.
    expect(n.action).toBeUndefined();
    expect(n.text).toContain('needs cloud setup');
  });
  // @req FR:reactor/sweep-driver/block.resolve.outcome
  it('marks the prompt notice resolved as Switched to Local when the owner picks a place on this Mac', async () => {
    const r = rig();
    r.queue('c/r#1');
    await r.driver.tick();
    r.driver.view();
    const id = promptId('c/r');
    expect(await call(r.routes, `/api/driver/prompts/${encodeURIComponent(id)}`, { choice: 'local-repo' })).toMatchObject({ status: 200 });
    await flush();
    await r.driver.tick();
    expect(resolvedOf(r, id)?.resolved?.outcome).toBe('Switched to Local');
  });
  // @req FR:reactor/sweep-driver/block.resolve.outcome
  it('marks the prompt notice resolved as No longer needed when its work leaves with no setup', async () => {
    const r = rig();
    r.queue('c/r#1');
    await r.driver.tick();
    r.driver.view();
    r.dispatcher.cancel('c/r#1');
    await r.driver.tick();
    expect(resolvedOf(r, promptId('c/r'))?.resolved?.outcome).toBe('No longer needed');
  });
  // @req FR:reactor/sweep-driver/block.resolve.outcome
  it('marks the Run locally notice resolved as Running locally when the owner accepts it', async () => {
    const r = rig({ values: { 'queue.agent.maxRetries': '1' } });
    r.missing.length = 0;
    r.queue('c/r#1');
    await r.driver.tick();
    const runId = r.cloud.started[0]!.ctx.runId!;
    r.cloud.started[0]!.finish({ status: 'failed', error: 'The cloud session is blocked.', noRetry: true, offerLocal: true });
    await flush();
    expect(r.driver.view().notices?.map((n) => n.id)).toEqual([`local:${runId}`]);
    await call(r.routes, `/api/runs/${runId}/local`);
    expect(resolvedOf(r, `local:${runId}`)?.resolved?.outcome).toBe('Running on this computer');
  });
  // @req FR:reactor/sweep-driver/block.resolve.outcome
  it('marks the breaker notice resolved as Resumed, and clears the blocked flag', async () => {
    nowMs = 0;
    const r = rig({ values: { 'queue.agent.maxRetries': '0', [RUN_IN_REPOS]: '' } });
    r.queue('l/r#1');
    await r.driver.tick();
    r.local.started[0]!.finish({ status: 'failed', error: 'Error: ENOSPC: no space left on device' });
    await flush();
    expect(r.driver.view().blocked?.notice).toBe('breaker');
    nowMs += RECHECK_MS;
    await r.driver.tick();
    await flush();
    r.local.started[1]!.finish({ status: 'done' });
    await flush();
    const v = r.driver.view();
    expect(v.blocked).toBeUndefined();
    expect(v.resolved?.find((n) => n.id === 'breaker')?.resolved?.outcome).toBe('Resumed');
  });
  // @req FR:reactor/sweep-driver/block.resolve.outcome
  it.each([
    ['auth', 'Signed in'],
    ['claude', 'Claude Code installed'],
    ['cloud', 'Cloud set up'],
  ] as const)('marks the check notice resolved when the %s check passes again', (id, outcome) => {
    const check: Preflight = { ok: false, checks: [{ id, ok: false, reason: 'Fix it.' }] };
    const r = rig({ check });
    expect(r.driver.view().blocked?.notice).toBe(id === 'auth' ? 'signin' : 'check');
    // The rig reads the same check object each time, so the check passes now.
    check.ok = true;
    check.checks[0]!.ok = true;
    const v = r.driver.view();
    expect(v.blocked).toBeUndefined();
    expect(v.resolved?.find((n) => n.id === (id === 'auth' ? 'signin' : 'check'))?.resolved?.outcome).toBe(outcome);
  });
});
