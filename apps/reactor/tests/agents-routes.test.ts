import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { ActionError } from '../src/host/actions';
import { startHost, type RunningHost } from '../src/host/serve';
import { createStore } from '../src/host/store';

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

describe('Sweep Manager routes', () => {
  const view = { status: 'not-found', folder: '/f', defaultFolder: '/f', maxWorkers: 3 };
  // @req FR:reactor/app/host.manager
  it('reads on GET, starts only on POST, and reveals on POST', async () => {
    const manager = { get: vi.fn(async () => view), start: vi.fn(async () => ({ ...view, status: 'running' })), reveal: vi.fn() };
    const base = await up({ manager: manager as never });
    expect(await (await fetch(`${base}/api/manager`)).json()).toEqual(view);
    expect((await fetch(`${base}/api/manager/start`)).status).toBe(405);
    expect(manager.start).not.toHaveBeenCalled();
    expect((await (await fetch(`${base}/api/manager/start`, { method: 'POST' })).json() as { status: string }).status).toBe('running');
    expect((await fetch(`${base}/api/manager/reveal`, { method: 'POST' })).status).toBe(204);
    expect(manager.reveal).toHaveBeenCalledOnce();
  });
  it('says why a start is refused', async () => {
    const base = await up({ manager: { get: async () => view as never, start: async () => { throw new ActionError(409, 'A Sweep Manager is already running.'); }, reveal: () => undefined } });
    const res = await fetch(`${base}/api/manager/start`, { method: 'POST' });
    expect(res.status).toBe(409);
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
    expect(await ok.json()).toEqual({ number: 3, url: 'https://x.test/3', branch: 'b' });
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
    expect(await ok.json()).toEqual({ number: 4, url: 'https://x.test/4', branch: 'chore/upgrade-catalyst-1.2.3' });
    expect(upgrade).toHaveBeenCalledWith({ repo: 'o/a', version: '1.2.3' });
  });
});
