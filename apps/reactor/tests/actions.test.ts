import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { ActionError, createActions, nextMonday, type Runner } from '../src/host/actions';
import { startHost, type RunningHost } from '../src/host/serve';
import { createStore } from '../src/host/store';

const tmp = () => mkdtempSync(join(tmpdir(), 'reactor-act-'));
const list: QueueList = { v: 1, at: 'x', user: 'u', rows: [], pendingLive: [], stalled: 0, hidden: 0 };
let host: RunningHost | undefined;
afterEach(async () => { await host?.close(); host = undefined; });

const make = (over: Partial<Parameters<typeof createActions>[0]> = {}) => {
  const dir = tmp();
  const file = join(dir, 'actions.json');
  return { dir, file, a: createActions({ file, now: () => new Date(2026, 11, 9, 10), ...over }) };
};

describe('nextMonday', () => {
  // @req FR:reactor/actions/set.kinds
  it('is the coming Monday at local midnight, never today', () => {
    expect(nextMonday(new Date(2026, 11, 9, 10))).toEqual(new Date(2026, 11, 14));
    expect(nextMonday(new Date(2026, 11, 14, 0, 0))).toEqual(new Date(2026, 11, 21));
    expect(nextMonday(new Date(2026, 11, 13, 23))).toEqual(new Date(2026, 11, 14));
  });
});

describe('actions store', () => {
  // @req FR:reactor/actions/set.input
  // @req FR:reactor/actions/$pr-action
  // @req FR:reactor/actions/set.one
  // @req FR:reactor/actions/set.store
  it('keeps one action per PR and saves it to the file', () => {
    const { a, file } = make();
    a.setAction('o/r#1', { kind: 'review' });
    a.setAction('o/r#1', { kind: 'sweep' });
    expect(a.get().actions.map((x) => x.kind)).toEqual(['sweep']);
    expect(JSON.parse(readFileSync(file, 'utf8')).actions).toHaveLength(1);
    a.clearAction('o/r#1');
    expect(a.get().actions).toEqual([]);
  });
  // @req FR:reactor/actions/set.store.atomic
  it('leaves no temp file', () => {
    const { a, dir } = make();
    a.setAction('o/r#1', { kind: 'done' });
    expect(existsSync(join(dir, `actions.json.${process.pid}.tmp`))).toBe(false);
  });
  // @req FR:reactor/actions/set.store.shape
  // @req FR:reactor/actions/$pr-comment
  it('ignores a saved action that is not an action', () => {
    const { a, file } = make();
    writeFileSync(file, JSON.stringify({ actions: [{ key: 'o/r#1', kind: 'nuke', at: 'x' }, { key: 'o/r#2', kind: 'done', at: 'x' }, 5], comments: 'x' }));
    expect(a.get().actions.map((x) => x.key)).toEqual(['o/r#2']);
    writeFileSync(file, 'not json');
    expect(a.get()).toEqual({ actions: [], comments: [] });
  });
  // @req FR:reactor/actions/set.kinds
  it('sets the snooze end to the coming Monday and ignores a client until', () => {
    const { a } = make();
    const s = a.setAction('o/r#1', { kind: 'snooze', until: '2000-01-01' });
    expect(new Date(s.until!)).toEqual(new Date(2026, 11, 14));
  });
  // @req FR:reactor/actions/set.kinds.snooze
  it('expires a snooze on read', () => {
    let t = new Date(2026, 11, 9, 10);
    const { a } = make({ now: () => t });
    a.setAction('o/r#1', { kind: 'snooze' });
    expect(a.get().actions).toHaveLength(1);
    t = new Date(2026, 11, 14, 0, 0, 1);
    expect(a.get().actions).toEqual([]);
  });
  // @req FR:reactor/actions/set.kinds.focus
  it('refuses autopilot in a focus repo', () => {
    const { a } = make({ focus: () => ['Xerilium/Focus'] });
    expect(() => a.setAction('xerilium/focus#3', { kind: 'autopilot' })).toThrow(ActionError);
    expect(() => a.setAction('xerilium/focus#3', { kind: 'approve' })).not.toThrow();
  });
  it('refuses an unknown kind and a bad key', () => {
    const { a } = make();
    expect(() => a.setAction('o/r#1', { kind: 'merge' })).toThrow(/not an action/);
    expect(() => a.setAction('nope', { kind: 'done' })).toThrow(/not a PR/);
  });
  // @req FR:reactor/actions/comment.input
  // @req FR:reactor/actions/comment.edit
  it('replaces a comment on a second put and removes it on delete', () => {
    const { a } = make();
    a.setComment('o/r#1', { text: 'one' });
    a.setComment('o/r#1', { text: ' two ' });
    expect(a.get().comments.map((c) => c.text)).toEqual(['two']);
    expect(() => a.setComment('o/r#1', { text: '  ' })).toThrow();
    a.clearComment('o/r#1');
    expect(a.get().comments).toEqual([]);
  });
});

describe('run', () => {
  const rig = () => {
    const calls: { args: string[]; cwd: string }[] = [];
    let fail: string | undefined;
    const runner: Runner = async (_f, args, cwd) => { calls.push({ args, cwd }); if (fail && args[2] === fail) throw new Error('boom'); };
    const root = tmp();
    mkdirSync(join(root, 'r'));
    const m = make({ runner, checkouts: () => root });
    return { ...m, calls, root, failOn: (n: string) => { fail = n; } };
  };
  // @req FR:reactor/actions/run.list
  it('refuses to run approve and autopilot until the owner confirms them', async () => {
    const { a, calls } = rig();
    a.setAction('o/r#1', { kind: 'approve' });
    a.setAction('o/r#2', { kind: 'autopilot' });
    a.setAction('o/r#3', { kind: 'sweep' });
    await expect(a.run([])).rejects.toMatchObject({ status: 409, detail: { pending: ['o/r#1', 'o/r#2'] } });
    await expect(a.run(['o/r#1'])).rejects.toMatchObject({ detail: { pending: ['o/r#2'] } });
    expect(calls).toEqual([]);
  });
  // @req FR:reactor/actions/run.execute
  // @req FR:reactor/actions/run.clear
  // @req FR:reactor/actions/run.checkout
  it('runs the CLI in the repo checkout and clears a done action', async () => {
    const { a, calls, root } = rig();
    a.setAction('o/r#7', { kind: 'review' });
    a.setAction('o/r#8', { kind: 'snooze' });
    const res = await a.run([]);
    expect(res.ran).toEqual(['o/r#7']);
    expect(calls).toEqual([{ args: ['pr', 'act', '7', 'review', '--json'], cwd: join(root, 'r') }]);
    expect(a.get().actions.map((x) => x.key)).toEqual(['o/r#8']);
  });
  // @req FR:reactor/actions/run.report
  it('keeps a failed action with its error, and a missing checkout fails that action only', async () => {
    const { a, failOn } = rig();
    failOn('1');
    a.setAction('o/r#1', { kind: 'sweep' });
    a.setAction('o/missing#2', { kind: 'sweep' });
    a.setAction('o/r#3', { kind: 'done' });
    const res = await a.run([]);
    expect(res.ran).toEqual(['o/r#3']);
    expect(res.failed.map((f) => f.key)).toEqual(['o/r#1', 'o/missing#2']);
    const kept = a.get().actions;
    expect(kept.find((x) => x.key === 'o/r#1')?.error).toBe('boom');
    expect(kept.find((x) => x.key === 'o/missing#2')?.error).toMatch(/No checkout/);
  });
  // @req FR:reactor/actions/run.manual
  // @req FR:reactor/actions/set.kinds
  it('keeps refresh and assist for the AI and reports them as skipped', async () => {
    const { a } = rig();
    a.setAction('o/r#1', { kind: 'refresh' });
    a.setAction('o/r#2', { kind: 'assist' });
    const res = await a.run([]);
    expect(res.ran).toEqual([]);
    expect(res.skipped).toEqual(['o/r#1', 'o/r#2']);
    expect(a.get().actions.map((x) => x.kind)).toEqual(['refresh', 'assist']);
  });
  // @req FR:reactor/actions/comment.instruction
  it('keeps comments and reports them as not run', async () => {
    const { a } = rig();
    a.setComment('o/r#1', { text: 'rebase' });
    expect((await a.run([])).skipped).toEqual(['o/r#1']);
    expect(a.get().comments).toHaveLength(1);
  });
});

describe('routes', () => {
  const start = async () => {
    const dir = tmp();
    const runs: string[][] = [];
    const actions = createActions({ file: join(dir, 'a.json'), focus: () => ['o/focus'], checkouts: () => dir, runner: async (_f, args) => { runs.push(args); } });
    mkdirSync(join(dir, 'r'));
    let rebuilds = 0;
    const store = { ...createStore({ read: async () => list, ttlMs: 60_000, now: Date.now }) };
    const rebuild = store.rebuild;
    store.rebuild = async () => { rebuilds++; await rebuild(); };
    host = await startHost({ store, extras: { actions, stateFile: join(dir, 's.json') }, port: 0 });
    const u = (p: string) => `${host!.origin}${p}`;
    return { u, runs, rebuilds: () => rebuilds, dir };
  };
  const put = (url: string, body: unknown) => fetch(url, { method: 'PUT', body: JSON.stringify(body) });
  // @req FR:reactor/actions/set.@http
  // @req FR:reactor/actions/set.@http.list
  // @req FR:reactor/actions/set.@http.put
  // @req FR:reactor/actions/set.@http.clear
  it('lists, puts, and clears an action and rebuilds the queue each time', async () => {
    const { u, rebuilds } = await start();
    expect((await put(u('/api/actions/o/r/5'), { kind: 'review' })).status).toBe(200);
    expect((await (await fetch(u('/api/actions'))).json()).actions).toHaveLength(1);
    expect((await fetch(u('/api/actions/o/r/5'), { method: 'DELETE' })).status).toBe(204);
    expect((await (await fetch(u('/api/actions'))).json()).actions).toEqual([]);
    expect(rebuilds()).toBe(2);
  });
  it('answers 409 with a plain message for autopilot in a focus repo, and 400 for a bad kind or key', async () => {
    const { u } = await start();
    const r = await put(u('/api/actions/o/focus/5'), { kind: 'autopilot' });
    expect(r.status).toBe(409);
    expect((await r.json()).message).toMatch(/Autopilot is off/);
    expect((await put(u('/api/actions/o/r/5'), { kind: 'x' })).status).toBe(400);
    expect((await put(u('/api/actions/o/r/abc'), { kind: 'done' })).status).toBe(404);
  });
  it('caps the body size and rejects bad JSON', async () => {
    const { u } = await start();
    expect((await put(u('/api/comments/o/r/1'), { text: 'x'.repeat(70_000) })).status).toBe(413);
    expect((await fetch(u('/api/comments/o/r/1'), { method: 'PUT', body: '{' })).status).toBe(400);
  });
  // @req FR:reactor/actions/comment.@http
  it('puts and deletes a comment', async () => {
    const { u } = await start();
    expect((await put(u('/api/comments/o/r/1'), { text: 'do it' })).status).toBe(200);
    expect((await (await fetch(u('/api/actions'))).json()).comments[0].text).toBe('do it');
    expect((await fetch(u('/api/comments/o/r/1'), { method: 'DELETE' })).status).toBe(204);
  });
  // @req FR:reactor/actions/run.@http
  it('answers 409 with the pending list, then runs on confirm', async () => {
    const { u, runs } = await start();
    await put(u('/api/actions/o/r/1'), { kind: 'approve' });
    const no = await fetch(u('/api/actions/run'), { method: 'POST' });
    expect(no.status).toBe(409);
    expect((await no.json()).pending).toEqual(['o/r#1']);
    const ok = await fetch(u('/api/actions/run'), { method: 'POST', body: JSON.stringify({ confirm: ['o/r#1'] }) });
    expect((await ok.json()).ran).toEqual(['o/r#1']);
    expect(runs).toEqual([['pr', 'act', '1', 'approve', '--json']]);
  });
  it('rejects a foreign origin', async () => {
    const { u } = await start();
    expect((await fetch(u('/api/actions'), { headers: { Origin: 'http://evil.test' } })).status).toBe(403);
  });
  // @req FR:reactor/queue-feed/fresh.@http.state
  // @req FR:reactor/queue-feed/fresh.@http.state.store
  // @req FR:reactor/queue-feed/fresh.@http.state.shape
  it('saves and returns the page state, and answers {} when it is missing or not an object', async () => {
    const { u, dir } = await start();
    expect(await (await fetch(u('/api/state'))).json()).toEqual({});
    expect((await put(u('/api/state'), { open: { a: true } })).status).toBe(204);
    expect(await (await fetch(u('/api/state'))).json()).toEqual({ open: { a: true } });
    expect((await put(u('/api/state'), [1])).status).toBe(400);
    writeFileSync(join(dir, 's.json'), '[1]');
    expect(await (await fetch(u('/api/state'))).json()).toEqual({});
  });
});
