import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { ActionError } from '../src/host/actions';
import { startHost, type RunningHost } from '../src/host/serve';
import { createStore } from '../src/host/store';
import { noLog } from '../src/host/log';
import { onBoard, refreshOne } from '../src/host/queue';

const empty: QueueList = { v: 1, at: '2026-12-17T10:00:00Z', user: 'me', rows: [], stalled: 0, hidden: 0 } as never;
let host: RunningHost | undefined;
afterEach(async () => { await host?.close(); host = undefined; });
const up = async (extras: Parameters<typeof startHost>[0]['extras']) => { host = await startHost({ store: createStore({ read: async () => empty, ttlMs: 60_000, now: Date.now }), port: 0, extras }); return `http://127.0.0.1:${host.port}`; };

describe('Catalyst route', () => {
  // @req FR:reactor/app/host.catalyst
  it('answers the repos asked for, and refuses a write method', async () => {
    const get = vi.fn(async (repos: string[]) => ({ current: '0.4.2', repos: Object.fromEntries(repos.map((r) => [r, { catalyst: true, version: '0.4.1' }])) }));
    const base = await up({ catalyst: { get } });
    expect(await (await fetch(`${base}/api/catalyst?repos=o/a,o/b`)).json()).toEqual({ current: '0.4.2', repos: { 'o/a': { catalyst: true, version: '0.4.1' }, 'o/b': { catalyst: true, version: '0.4.1' } } });
    expect(get).toHaveBeenCalledWith(['o/a', 'o/b']);
    expect((await fetch(`${base}/api/catalyst`, { method: 'POST' })).status).toBe(405);
  });
  it('shows the status and message of a refusal', async () => {
    const base = await up({ catalyst: { get: async () => { throw new ActionError(401, 'No GitHub token.'); } } });
    const res = await fetch(`${base}/api/catalyst`);
    expect(res.status).toBe(401);
    expect((await res.json() as { message: string }).message).toBe('No GitHub token.');
  });
});

describe('Catalyst refresh route', () => {
  // @req FR:reactor/app/host.catalyst.refresh
  it('reads one repo again on POST, and reads an open install PR into the board', async () => {
    const refresh = vi.fn(async (repo: string) => repo === 'o/open'
      ? { catalyst: false, installBranch: 'feat/install-catalyst', installPr: { number: 5, url: 'https://github.com/o/open/pull/5', state: 'open' as const } }
      : { catalyst: false, installPr: { number: 2, url: 'https://github.com/o/m/pull/2', state: 'merged' as const } });
    const refreshPr = vi.fn(async () => true);
    const base = await up({ catalyst: { get: vi.fn(), refresh }, refreshPr });
    expect((await fetch(`${base}/api/catalyst/refresh`)).status).toBe(405);
    const open = await (await fetch(`${base}/api/catalyst/refresh`, { method: 'POST', body: JSON.stringify({ repo: 'o/open' }) })).json();
    expect(open).toEqual({ catalyst: false, installBranch: 'feat/install-catalyst', installPr: { number: 5, url: 'https://github.com/o/open/pull/5', state: 'open', key: 'o/open#5', listed: true } });
    expect(refreshPr).toHaveBeenCalledWith('o/open#5');
    // A merged PR is not read into the board.
    expect(await (await fetch(`${base}/api/catalyst/refresh`, { method: 'POST', body: JSON.stringify({ repo: 'o/m' }) })).json()).toEqual({ catalyst: false, installPr: { number: 2, url: 'https://github.com/o/m/pull/2', state: 'merged' } });
    expect(refreshPr).toHaveBeenCalledTimes(1);
  });
});

describe('no Sweep Manager', () => {
  // @req FR:reactor/sweep-driver/preflight.check.legacy
  it('answers 404 on the old manager routes', async () => {
    const base = await up({});
    expect((await fetch(`${base}/api/manager`)).status).toBe(404);
    expect((await fetch(`${base}/api/manager/start`, { method: 'POST' })).status).toBe(404);
  });
});

describe('Commands and install routes', () => {
  // @req FR:reactor/app/host.commands
  // @req FR:reactor/app/host.commands.repo
  it('lists the commands on GET only, for the repos the page names', async () => {
    const list = vi.fn((repos?: string[]) => ({ platforms: [{ id: 'claude', name: 'Claude Code', runs: true }], commands: [{ name: '/a', source: 'user' as const, platform: 'claude' }], repos: Object.fromEntries((repos ?? []).map((r) => [r, { commands: [] }])) }));
    const base = await up({ commands: { list } });
    expect(await (await fetch(`${base}/api/commands?repos=o/a,o/b`)).json()).toEqual({ platforms: [{ id: 'claude', name: 'Claude Code', runs: true }], commands: [{ name: '/a', source: 'user', platform: 'claude' }], repos: { 'o/a': { commands: [] }, 'o/b': { commands: [] } } });
    expect(list).toHaveBeenCalledWith(['o/a', 'o/b']);
    expect((await fetch(`${base}/api/commands`, { method: 'POST' })).status).toBe(405);
  });
  // @req FR:reactor/app/host.install
  // @req FR:reactor/app/host.install.inputs
  // @req FR:reactor/app/host.install.can
  it('installs on POST with the repo and the init inputs, says why it refused, and answers the check on GET', async () => {
    const install = vi.fn(async (i: { repo: string }) => { if (i.repo === 'o/done') throw new ActionError(409, 'It is a Catalyst repo already.'); return { number: 3, url: 'https://x.test/3', branch: 'b' }; });
    const can = vi.fn(async () => ({ ok: false, reason: 'Git is not installed.' }));
    const base = await up({ install: { install, can, upgrade: vi.fn() } });
    expect(await (await fetch(`${base}/api/catalyst/install`)).json()).toEqual({ ok: false, reason: 'Git is not installed.' });
    expect((await fetch(`${base}/api/catalyst/install`, { method: 'PUT' })).status).toBe(405);
    expect(install).not.toHaveBeenCalled();
    const ok = await fetch(`${base}/api/catalyst/install`, { method: 'POST', body: JSON.stringify({ repo: 'o/a', platform: ['claude', 'cursor'], setup: 'manual', labels: false }) });
    expect(await ok.json()).toEqual({ number: 3, url: 'https://x.test/3', branch: 'b', key: 'o/a#3', listed: false });
    expect(install).toHaveBeenCalledWith({ repo: 'o/a', platform: ['claude', 'cursor'], setup: 'manual', labels: false });
    const no = await fetch(`${base}/api/catalyst/install`, { method: 'POST', body: JSON.stringify({ repo: 'o/done' }) });
    expect(no.status).toBe(409);
  });
  // @req FR:reactor/app/host.upgrade
  it('upgrades on POST with the repo and the version, and answers the check on GET', async () => {
    const upgrade = vi.fn(async () => ({ number: 4, url: 'https://x.test/4', branch: 'chore/upgrade-catalyst-1.2.3' }));
    const base = await up({ install: { install: vi.fn(), can: async () => ({ ok: true }), upgrade } });
    expect(await (await fetch(`${base}/api/catalyst/upgrade`)).json()).toEqual({ ok: true });
    expect((await fetch(`${base}/api/catalyst/upgrade`, { method: 'PUT' })).status).toBe(405);
    const ok = await fetch(`${base}/api/catalyst/upgrade`, { method: 'POST', body: JSON.stringify({ repo: 'o/a', version: '1.2.3' }) });
    expect(await ok.json()).toEqual({ number: 4, url: 'https://x.test/4', branch: 'chore/upgrade-catalyst-1.2.3', key: 'o/a#4', listed: false });
    expect(upgrade).toHaveBeenCalledWith({ repo: 'o/a', version: '1.2.3' });
  });
  // @req FR:reactor/app/host.install.refresh
  // @req FR:reactor/app/host.install.branch
  it('reads the new or the open PR into the board as one PR before it answers, and answers its key', async () => {
    const order: string[] = [];
    const refreshPr = vi.fn(async (key: string) => { order.push(`read ${key}`); return true; });
    const install = vi.fn(async (i: { repo: string }) => {
      if (i.repo === 'o/open') throw new ActionError(409, 'A PR from feat/install-catalyst is already open in o/open.', { code: 'pr-open', branch: 'feat/install-catalyst', pr: { number: 9, url: 'https://x.test/9' } });
      if (i.repo === 'o/fail') throw new ActionError(502, 'The push failed.');
      order.push('install');
      return { number: 3, url: 'https://x.test/3', branch: 'feat/install-catalyst' };
    });
    const base = await up({ install: { install, can: async () => ({ ok: true }), upgrade: vi.fn(async () => ({ number: 4, url: 'https://x.test/4', branch: 'u' })) }, refreshPr });
    const ok = await fetch(`${base}/api/catalyst/install`, { method: 'POST', body: JSON.stringify({ repo: 'o/a' }) });
    expect(await ok.json()).toEqual({ number: 3, url: 'https://x.test/3', branch: 'feat/install-catalyst', key: 'o/a#3', listed: true });
    expect(order).toEqual(['install', 'read o/a#3']);
    const open = await fetch(`${base}/api/catalyst/install`, { method: 'POST', body: JSON.stringify({ repo: 'o/open' }) });
    expect(open.status).toBe(409);
    expect(await open.json()).toEqual({ message: 'A PR from feat/install-catalyst is already open in o/open.', code: 'pr-open', branch: 'feat/install-catalyst', pr: { number: 9, url: 'https://x.test/9', key: 'o/open#9', listed: true } });
    expect(refreshPr).toHaveBeenLastCalledWith('o/open#9');
    expect((await fetch(`${base}/api/catalyst/install`, { method: 'POST', body: JSON.stringify({ repo: 'o/fail' }) })).status).toBe(502);
    expect(refreshPr).toHaveBeenCalledTimes(2);
    await fetch(`${base}/api/catalyst/upgrade`, { method: 'POST', body: JSON.stringify({ repo: 'o/b', version: '1.2.3' }) });
    expect(refreshPr).toHaveBeenLastCalledWith('o/b#4');
    // A read that fails, or leaves the PR off the board, answers listed false, so the page opens the link as a plain page.
    refreshPr.mockRejectedValueOnce(new Error('rate limited'));
    expect(await (await fetch(`${base}/api/catalyst/install`, { method: 'POST', body: JSON.stringify({ repo: 'o/c' }) })).json()).toMatchObject({ key: 'o/c#3', listed: false });
    refreshPr.mockResolvedValueOnce(false);
    expect(await (await fetch(`${base}/api/catalyst/install`, { method: 'POST', body: JSON.stringify({ repo: 'o/d' }) })).json()).toMatchObject({ key: 'o/d#3', listed: false });
  });
  // @req FR:reactor/app/host.install.refresh
  // @req FR:reactor/actions/refresh.one.overtaken
  it('has the new PR in the queue view as soon as the install answers, also when a full read overtook the one-PR read', async () => {
    const row = (n: number) => ({ url: `https://github.com/o/a/pull/${n}`, repo: 'o/a', number: n }) as never;
    let rows: QueueList['rows'] = [row(1)];
    let release!: () => void;
    const slow = new Promise<void>((ok) => { release = ok; });
    // The first full read is slow and has no PR 3: GitHub search does not list a PR that new.
    let reads = 0;
    const store = createStore({ read: async () => { reads++; if (reads === 2) await slow; return { ...empty, rows }; }, ttlMs: 60_000, now: Date.now });
    await store.get();
    let calls = 0;
    const readOne = vi.fn(async (): Promise<QueueList | undefined> => {
      calls++;
      // The first patch loses to the full read that began meanwhile.
      if (calls === 1) { void store.rebuild(); setTimeout(release, 20); return undefined; }
      rows = [row(1), row(3)];
      return { ...empty, rows };
    });
    const install = vi.fn(async () => ({ number: 3, url: 'https://github.com/o/a/pull/3', branch: 'feat/install-catalyst' }));
    host = await startHost({ store, port: 0, extras: { install: { install, can: async () => ({ ok: true }), upgrade: vi.fn() }, refreshPr: (key) => refreshOne(key, { readOne, ready: () => true, store, log: noLog }) } });
    const base = `http://127.0.0.1:${host.port}`;
    const res = await (await fetch(`${base}/api/catalyst/install`, { method: 'POST', body: JSON.stringify({ repo: 'o/a' }) })).json() as { key: string; listed: boolean };
    expect(res).toMatchObject({ key: 'o/a#3', listed: true });
    expect(readOne).toHaveBeenCalledTimes(2);
    const view = await (await fetch(`${base}/api/queue`)).json() as QueueList;
    expect(view.rows.map((r) => r.url)).toContain('https://github.com/o/a/pull/3');
    expect(onBoard(view, 'O/A#3')).toBe(true);
    expect(onBoard(view, 'o/a#2')).toBe(false);
  });
});
