import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { GitHubWriter } from '@xerilium/catalyst-queue/write';
import { createActions } from '../src/host/actions';
import { createHistory, withHistory } from '../src/host/history';
import type { HistoryEntry } from '../src/host/driver/types';
import { startHost } from '../src/host/serve';
import { createStore } from '../src/host/store';

type Pr = { number: number; body?: string; base?: string; head?: string; milestone?: number };

/** A GitHub in memory: no call leaves the test. */
const fake = (prs: Pr[], over: (method: string, path: string) => number | undefined = () => undefined) => {
  const writes: { method: string; path: string; body: Record<string, unknown> }[] = [];
  const milestones = [{ number: 1, title: 'v1' }];
  const pr = (p: Pr) => ({ number: p.number, title: `PR ${p.number}`, body: p.body ?? '', head: { ref: p.head ?? `b${p.number}`, repo: { full_name: 'o/r' } }, base: { ref: p.base ?? 'main' }, ...(p.milestone ? { milestone: { number: p.milestone, title: `v${p.milestone}` } } : {}) });
  const w = new GitHubWriter('t', async (url, init) => {
    const path = url.replace('https://api.github.com', '');
    const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    const status = over(init.method, path) ?? 200;
    let json: unknown = {};
    if (status < 300) {
      if (init.method !== 'GET') writes.push({ method: init.method, path, body });
      if (path.startsWith('/repos/o/r/milestones')) json = init.method === 'GET' ? milestones : { number: 9, title: body.title };
      else if (path.startsWith('/repos/o/r/pulls?')) json = prs.map(pr);
      else if (/\/pulls\/\d+$/.test(path)) {
        const p = prs.find((x) => path.endsWith(`/${x.number}`))!;
        if (init.method === 'PATCH') p.body = String(body.body);
        json = pr(p);
      } else if (path.endsWith('/blocked_by')) json = [];
    }
    return { ok: status < 300, status, json: async () => json };
  });
  return { w, writes };
};

const make = (w: GitHubWriter) => {
  const refreshed: string[] = [];
  const a = createActions({ file: join(mkdtempSync(join(tmpdir(), 'reactor-pre-')), 'a.json'), writer: async () => w, refresh: async (k) => { refreshed.push(k); } });
  return { a, refreshed };
};

describe('milestone of a PR', () => {
  // @req FR:reactor/actions/milestone.set
  it('sets and removes it, then reads the PR again', async () => {
    const { w, writes } = fake([{ number: 2 }]);
    const { a, refreshed } = make(w);
    expect((await a.setMilestone('o/r#2', { number: 1 })).message).toMatch(/milestone of .* to v1/);
    await a.setMilestone('o/r#2', { number: null });
    expect(writes.map((x) => x.body)).toEqual([{ milestone: 1 }, { milestone: null }]);
    expect(refreshed).toEqual(['o/r#2', 'o/r#2']);
  });
  // @req FR:reactor/actions/milestone.create
  it('creates one and sets it', async () => {
    const { w, writes } = fake([{ number: 2 }]);
    await make(w).a.setMilestone('o/r#2', { title: ' v9 ', dueOn: '2027-01-05' });
    expect(writes.map((x) => x.body)).toEqual([{ title: 'v9', due_on: '2027-01-05T12:00:00Z' }, { milestone: 9 }]);
  });
  // @req FR:reactor/actions/milestone.create.partial
  it('says the milestone exists when the PR did not get it', async () => {
    const { w } = fake([{ number: 2 }], (m) => (m === 'PATCH' ? 403 : undefined));
    await expect(make(w).a.setMilestone('o/r#2', { title: 'v9' })).rejects.toThrow(/^Created milestone v9, but could not set it/);
  });
  // @req FR:reactor/actions/milestone.set
  it('refuses a change that is none, with no write', async () => {
    const { w, writes } = fake([{ number: 2 }]);
    const { a } = make(w);
    for (const bad of [{}, { number: 'x' }, { title: ' ' }, { title: 'v', dueOn: 'soon' }]) await expect(a.setMilestone('o/r#2', bad)).rejects.toMatchObject({ status: 400 });
    expect(writes).toEqual([]);
  });
  // @req FR:reactor/actions/milestone.history
  it('writes one History entry, done or failed', async () => {
    const seen: HistoryEntry[] = [];
    const h = createHistory(); h.bind((e) => seen.push(e));
    const { w } = fake([{ number: 2 }], (m) => (m === 'PATCH' ? 403 : undefined));
    const a = withHistory(make(w).a, h);
    await expect(a.setMilestone!('o/r#2', { number: 1 })).rejects.toThrow();
    expect(seen).toEqual([expect.objectContaining({ action: 'milestone', outcome: 'failed' })]);
  });
});

/** 3 waits on 2, 2 waits on 1; 4 is stacked on 1; 5 has its line in a sentence. */
const chain = (): Pr[] => [{ number: 1, milestone: 1 }, { number: 2, body: 'Depends on #1', milestone: 1 }, { number: 3, body: 'Depends on #2' }, { number: 4, base: 'b1' }, { number: 5, body: 'Depends on #1 for the API' }, { number: 6, milestone: 1 }];

describe('what waits on a PR', () => {
  // @req FR:reactor/actions/blocks.list
  it('lists the other open PRs with what waits and why it cannot change', async () => {
    const r = await make(fake(chain()).w).a.blockChoices('o/r#1');
    expect(r.milestone).toBe('v1');
    expect(r.choices.map((c) => [c.number, c.waits, c.locked ?? '', !!c.inMilestone])).toEqual([[2, true, '', true], [3, false, '', false], [4, true, 'stack', false], [5, true, 'text', false], [6, false, '', true]]);
  });
  // @req FR:reactor/actions/blocks.cycle
  it('locks a choice that makes a cycle and refuses it before any write', async () => {
    const { w, writes } = fake(chain());
    const { a } = make(w);
    expect((await a.blockChoices('o/r#3')).choices.filter((c) => c.locked === 'cycle').map((c) => c.number)).toEqual([1, 2]);
    await expect(a.setBlocks('o/r#3', { add: [6, 1], remove: [] })).rejects.toMatchObject({ status: 409 });
    expect(writes).toEqual([]);
  });
  // @req FR:reactor/actions/blocks.line
  // @req FR:reactor/actions/blocks.click
  it('adds and removes only the lines, and reads each changed PR again', async () => {
    const prs = chain();
    const { w, writes } = fake(prs);
    const { a, refreshed } = make(w);
    const r = await a.setBlocks('o/r#1', { add: [6], remove: [2] });
    expect(writes.map((x) => [x.path, x.body.body])).toEqual([['/repos/o/r/pulls/6', 'Depends on #1'], ['/repos/o/r/pulls/2', '']]);
    expect(refreshed).toEqual(['o/r#6', 'o/r#2']);
    expect(r.changed).toEqual([6, 2]);
    expect(r.message).toMatch(/now waits on/);
  });
  // @req FR:reactor/actions/blocks.line.text
  it('refuses to remove a wait it cannot remove', async () => {
    const { w, writes } = fake(chain());
    const { a } = make(w);
    for (const n of [4, 5]) await expect(a.setBlocks('o/r#1', { add: [], remove: [n] })).rejects.toMatchObject({ status: 409 });
    expect(writes).toEqual([]);
  });
  // @req FR:reactor/actions/blocks.partial
  it('names each PR it could not change', async () => {
    const { w } = fake(chain(), (m, p) => (m === 'PATCH' && p.endsWith('/6') ? 403 : undefined));
    await expect(make(w).a.setBlocks('o/r#1', { add: [3, 6], remove: [] })).rejects.toThrow(/Saved 1 change\. Could not change .*6/);
  });
  // @req FR:reactor/actions/blocks.history
  it('writes one History entry for a save', async () => {
    const h = createHistory(); const record = vi.fn(); h.bind(record);
    await withHistory(make(fake(chain()).w).a, h).setBlocks!('o/r#1', { add: [6], remove: [] });
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0]![0]).toMatchObject({ action: 'blocks', outcome: 'done' });
  });
});

describe('what a PR waits on', () => {
  // @req FR:reactor/actions/blocks.list
  // @req FR:reactor/actions/blocks.cycle
  it('lists what the PR waits on, and locks a choice that makes a cycle', async () => {
    const r = await make(fake(chain()).w).a.blockChoices('o/r#2', 'blockedBy');
    expect(r.choices.map((c) => [c.number, c.waits, c.locked ?? ''])).toEqual([[1, true, ''], [3, false, 'cycle'], [4, false, ''], [5, false, ''], [6, false, '']]);
  });
  // @req FR:reactor/actions/blocks.line
  // @req FR:reactor/actions/blocks.click
  it('writes the lines into this PR in one write, and reads it again', async () => {
    const { w, writes } = fake(chain());
    const { a, refreshed } = make(w);
    const r = await a.setBlocks('o/r#2', { add: [4, 6], remove: [1] }, 'blockedBy');
    expect(writes.map((x) => [x.path, x.body.body])).toEqual([['/repos/o/r/pulls/2', 'Depends on #4\n\nDepends on #6']]);
    expect(refreshed).toEqual(['o/r#2']);
    expect(r.message).toMatch(/now waits on 2 PRs\..*no longer waits on 1 PR\./);
  });
  // @req FR:reactor/actions/blocks.cycle
  it('refuses a cycle before any write', async () => {
    const { w, writes } = fake(chain());
    await expect(make(w).a.setBlocks('o/r#1', { add: [3], remove: [] }, 'blockedBy')).rejects.toMatchObject({ status: 409 });
    expect(writes).toEqual([]);
  });
});

describe('the routes', () => {
  // @req FR:reactor/actions/milestone.@http
  // @req FR:reactor/actions/blocks.@http
  it('serves the milestones and the choices, and saves on PUT', async () => {
    const { w, writes } = fake(chain());
    const dir = mkdtempSync(join(tmpdir(), 'reactor-pre-'));
    const store = createStore({ read: async () => ({ v: 1 as const, at: 'x', user: 'u', rows: [], pendingLive: [], stalled: 0, hidden: 0 }), ttlMs: 60_000, now: Date.now });
    const host = await startHost({ store, extras: { actions: make(w).a, stateFile: join(dir, 's.json'), bannersFile: join(dir, 'b.json') }, port: 0 });
    try {
      const call = async (path: string, body?: unknown) => {
        const res = await fetch(`${host.origin}${path}`, { ...(body ? { method: 'PUT', body: JSON.stringify(body) } : {}) });
        return { status: res.status, json: (await res.json()) as Record<string, unknown> };
      };
      expect((await call('/api/milestones?repo=o/r')).json).toEqual({ milestones: [{ number: 1, title: 'v1' }] });
      expect((await call('/api/milestone/o/r/2', { number: 1 })).status).toBe(200);
      expect((await call('/api/blocks/o/r/1')).json).toMatchObject({ milestone: 'v1' });
      expect((await call('/api/blocks/o/r/1', { add: [6], remove: [] })).json).toMatchObject({ changed: [6] });
      expect((await call('/api/blocks/o/r/3', { add: [1], remove: [] })).status).toBe(409);
      expect(((await call('/api/blocked-by/o/r/2')).json as { choices: { number: number; waits: boolean }[] }).choices[0]).toMatchObject({ number: 1, waits: true });
      expect((await call('/api/blocked-by/o/r/3', { add: [6], remove: [] })).json).toMatchObject({ changed: [6] });
      expect(writes).toHaveLength(3);
    } finally { await host.close(); }
  });
});
