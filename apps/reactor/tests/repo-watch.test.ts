import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { HistoryEntry } from '../src/host/driver/types';
import { createRepoRoutes, createRepoWatch, type RepoStatus } from '../src/host/repo-watch';
import { startHost } from '../src/host/serve';
import { createStore } from '../src/host/store';

function rig(owners: string[], answers: Record<string, RepoStatus | Error>) {
  const sign = { v: 'token-a' };
  const asked: string[] = [];
  const dir = mkdtempSync(join(tmpdir(), 'reactor-repo-watch-'));
  const state = { owners: [...owners], answers };
  const history: HistoryEntry[] = [];
  let t = Date.parse('2026-12-27T10:00:00Z');
  const w = createRepoWatch({
    file: join(dir, 'repos-gone.json'),
    owners: () => state.owners,
    saveOwners: (e) => { state.owners = e; },
    signature: async () => sign.v,
    status: async (repo) => { asked.push(repo.toLowerCase()); const a = state.answers[repo.toLowerCase()] ?? { state: 'ok' as const }; if (a instanceof Error) throw a; return a; },
    record: (e) => history.push(e),
    name: (repo) => repo.split('/')[1]!,
    now: () => t,
  });
  return { w, state, history, sign, asked, advance: (ms: number) => { t += ms; } };
}

describe('the watch of repos that move or go', () => {
  // @req FR:reactor/github-connection/read.gone.notice
  it('tells the owner once that a repo cannot be seen, with the cause, and lists it quietly', async () => {
    const r = rig(['acme/app', 'acme/gone', 'acme'], { 'acme/gone': { state: 'gone', cause: 'GitHub says the repo is not found. It was deleted, renamed, or the sign-in lost access.' } });
    await r.w.check();
    await r.w.check();
    expect(r.history).toHaveLength(1);
    expect(r.history[0]).toMatchObject({ key: 'acme/gone', kind: 'check', action: 'repo-gone', outcome: 'failed', what: 'Reactor can no longer see gone. Its PRs left the board.', cause: expect.stringContaining('deleted, renamed, or the sign-in lost access') });
    expect(r.w.list().gone).toEqual([{ repo: 'acme/gone', at: '2026-12-27T10:00:00.000Z', cause: expect.stringContaining('not found') }]);
    // Nothing is removed from the repos Reactor reads: a private repo answers not found when the token loses access.
    expect(r.state.owners).toEqual(['acme/app', 'acme/gone', 'acme']);
  });

  // @req FR:reactor/github-connection/read.gone.keep
  it('asks about a listed repo again only after the sign-in changed, or when the owner says so', async () => {
    const r = rig(['acme/gone'], { 'acme/gone': { state: 'gone', cause: 'It is not found.' } });
    await r.w.check();
    r.asked.length = 0;
    await r.w.check();
    await r.w.check();
    expect(r.asked).toEqual([]);
    // Another sign-in: the repo is seen again, and it leaves the list with no new notice.
    r.sign.v = 'token-b';
    r.state.answers['acme/gone'] = { state: 'ok' };
    await r.w.check();
    expect(r.asked).toEqual(['acme/gone']);
    expect(r.w.list().gone).toEqual([]);
    expect(r.history).toHaveLength(1);
    expect(r.state.owners).toEqual(['acme/gone']);
  });

  // @req FR:reactor/github-connection/read.gone.readd
  it('checks a listed repo on request: it leaves the list when seen, stays with its cause when not, and a repo that is not listed is refused', async () => {
    const r = rig(['acme/gone'], { 'acme/gone': { state: 'gone', cause: 'It is not found.' } });
    await r.w.check();
    expect((await r.w.recheck('acme/gone')).gone).toHaveLength(1);
    r.state.answers['acme/gone'] = { state: 'ok' };
    expect((await r.w.recheck('Acme/Gone')).gone).toEqual([]);
    await expect(r.w.recheck('acme/other')).rejects.toMatchObject({ status: 404 });
  });

  // @req FR:reactor/github-connection/read.gone.remove
  it('removes a listed repo from the repos Reactor reads only when the owner asks', async () => {
    const r = rig(['acme/app', 'acme/gone'], { 'acme/gone': { state: 'gone', cause: 'It is not found.' } });
    await r.w.check();
    await r.w.remove('acme/gone');
    expect(r.state.owners).toEqual(['acme/app']);
    expect(r.w.list().gone).toEqual([]);
    await expect(r.w.remove('acme/gone')).rejects.toMatchObject({ status: 404 });
  });

  // @req FR:reactor/github-connection/read.moved
  it('maps the saved name to the new name when a repo moved, and tells the owner once', async () => {
    const r = rig(['Acme/Old', 'acme/other'], { 'acme/old': { state: 'moved', to: 'newco/renamed' } });
    await r.w.check();
    await r.w.check();
    expect(r.state.owners).toEqual(['newco/renamed', 'acme/other']);
    expect(r.history).toEqual([expect.objectContaining({ key: 'newco/renamed', action: 'repo-moved', outcome: 'done', what: 'Old moved to newco/renamed. Reactor follows it there.' })]);
    expect(r.w.list().moved).toEqual([{ from: 'Acme/Old', to: 'newco/renamed', at: '2026-12-27T10:00:00.000Z' }]);
  });

  // @req FR:reactor/github-connection/read.moved
  it('keeps one entry when the new name is in the list already', async () => {
    const r = rig(['acme/old', 'newco/renamed'], { 'acme/old': { state: 'moved', to: 'newco/renamed' } });
    await r.w.check();
    expect(r.state.owners).toEqual(['newco/renamed']);
  });

  // @req FR:reactor/github-connection/read.gone.notice
  it('never lists a repo for a failed check: a network error or a rate limit says nothing', async () => {
    const r = rig(['acme/app'], { 'acme/app': new Error('Could not reach GitHub.') });
    await r.w.check();
    expect(r.history).toEqual([]);
    expect(r.w.list()).toEqual({ gone: [], moved: [] });
    expect(r.state.owners).toEqual(['acme/app']);
  });

  // @req FR:reactor/github-connection/read.gone.notice
  it('keeps the list over a restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reactor-repo-watch-'));
    const make = () => createRepoWatch({ file: join(dir, 'g.json'), owners: () => ['acme/gone'], saveOwners: () => undefined, signature: async () => 's', status: async () => ({ state: 'gone', cause: 'x' }), record: () => undefined, name: (r) => r, now: () => 5 });
    await make().check();
    expect(make().list().gone).toHaveLength(1);
  });
});

describe('the routes of the repo list', () => {
  // @req FR:reactor/github-connection/read.gone.readd
  it('answers the quiet list, checks a repo again by POST, and removes one by POST', async () => {
    const r = rig(['acme/gone'], { 'acme/gone': { state: 'gone', cause: 'It is not found.' } });
    await r.w.check();
    const host = await startHost({ store: createStore({ read: async () => ({ v: 1, at: 't', user: 'u', rows: [], stalled: 0, hidden: 0 }), ttlMs: 60_000, now: Date.now }), port: 0, extras: { repos: createRepoRoutes(r.w) } as never });
    try {
      const post = (body: unknown) => fetch(`${host.origin}/api/repos/readd`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      expect(((await (await fetch(`${host.origin}/api/repos/gone`)).json()) as { gone: unknown[] }).gone).toHaveLength(1);
      expect((await post({ repo: 'acme/nope' })).status).toBe(404);
      expect((await post({})).status).toBe(400);
      expect((await post({ repo: 'acme/gone' })).status).toBe(200);
      expect(r.w.list().gone).toHaveLength(1);
      const rm = await fetch(`${host.origin}/api/repos/remove`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ repo: 'acme/gone' }) });
      expect(rm.status).toBe(200);
      expect(r.state.owners).toEqual([]);
      expect(r.w.list().gone).toEqual([]);
    } finally { await host.close(); }
  });
});
