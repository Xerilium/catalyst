import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createSetup, createSetupRoutes, type SetupDeps } from '../src/host/setup';
import { startHost, type RunningHost } from '../src/host/serve';
import { createStore } from '../src/host/store';

/** Every tool is ready and signed in, so the repos read is allowed; nothing real starts. */
function rig(o: Partial<SetupDeps> & { signedIn?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'reactor-setup-repos-'));
  const saved: string[][] = [];
  const setup = createSetup({
    env: { PATH: '/bin', ...(o.signedIn === false ? {} : { GITHUB_TOKEN: 'x' }) }, platform: 'darwin', file: join(dir, 'setup.json'),
    run: async (cmd, args) => (cmd === 'gh' && args[0] === 'auth' && o.signedIn === false ? { code: 1, out: '' } : { code: 0, out: `${cmd} 1.0.0\n` }),
    preflight: async () => ({ checks: [{ id: 'claude', ok: true, reason: '' }, { id: 'auth', ok: true, reason: '' }], version: '1.0.0' }),
    path: async () => '/bin', reach: async () => true, every: () => () => undefined,
    saveRepos: async (names) => { saved.push(names); },
    ...o,
  });
  return { setup, saved };
}

describe('the repos of the setup', () => {
  // @req FR:reactor/setup/repos.count
  it('reports how many repos the sign-in can read, and the plain reason when the read failed', async () => {
    expect((await rig({ repos: async () => ({ found: 0 }) }).setup.get()).repos).toEqual({ found: 0 });
    expect((await rig({ repos: async () => ({ found: 12 }) }).setup.get()).repos).toEqual({ found: 12 });
    const failed = await rig({ repos: async () => { throw new Error('GitHub read failed: Bad credentials'); } }).setup.get();
    expect(failed.repos?.found).toBe(0);
    expect(failed.repos?.error).toMatch(/sign-in|credentials/i);
    expect(failed.repos?.error).not.toMatch(/Error:|at \w+ \(/);
    // With no repos source the view has no field.
    expect((await rig().setup.get()).repos).toBeUndefined();
  });

  // @req FR:reactor/setup/repos.count
  it('reads no repos before GitHub is signed in, so it makes no call', async () => {
    let calls = 0;
    const v = await rig({ signedIn: false, repos: async () => { calls++; return { found: 3 }; } }).setup.get();
    expect(calls).toBe(0);
    expect(v.repos).toBeUndefined();
  });

  // @req FR:reactor/setup/repos.save
  it('saves the names of owners and repos once each, and refuses a bad name with a plain message', async () => {
    const r = rig({ repos: async () => ({ found: 0 }) });
    await r.setup.saveRepos(['acme/app', ' Acme/App ', 'acme', 'octo-org/tool.js']);
    expect(r.saved).toEqual([['acme/app', 'acme', 'octo-org/tool.js']]);
    for (const bad of [[], 'acme/app', ['a/b/c'], ['bad name'], ['../x'], [''], [5], Array.from({ length: 101 }, (_, i) => `o/r${i}`)]) {
      await expect(r.setup.saveRepos(bad as never), JSON.stringify(bad).slice(0, 30)).rejects.toMatchObject({ status: 400 });
    }
    expect(r.saved).toHaveLength(1);
  });

  // @req FR:reactor/setup/repos.save
  it('answers a save that fails with a plain message', async () => {
    const r = rig({ saveRepos: async () => { throw new Error('EACCES: permission denied, open /x/y.json'); } });
    await expect(r.setup.saveRepos(['acme/app'])).rejects.toMatchObject({ status: 500, message: expect.not.stringMatching(/EACCES|\/x\/y/) });
  });
});

describe('the repos route', () => {
  let host: RunningHost | undefined;
  afterEach(async () => { await host?.close(); host = undefined; });
  // @req FR:reactor/setup/repos.save
  it('takes POST /api/setup/repos with names and answers the view', async () => {
    const r = rig({ repos: async () => ({ found: 0 }) });
    host = await startHost({ store: createStore({ read: async () => ({ v: 1, at: 't', user: 'u', rows: [], stalled: 0, hidden: 0 }), ttlMs: 60_000, now: Date.now }), port: 0, extras: { setup: createSetupRoutes(r.setup) } as never });
    const res = await fetch(`${host.origin}/api/setup/repos`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ names: ['acme/app'] }) });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { repos: { found: number } }).repos.found).toBe(0);
    expect(r.saved).toEqual([['acme/app']]);
    const bad = await fetch(`${host.origin}/api/setup/repos`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ names: 'x' }) });
    expect(bad.status).toBe(400);
  });
});
