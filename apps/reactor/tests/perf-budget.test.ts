import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Poller } from '@xerilium/catalyst-queue/poll';
import type { QueueList } from '@xerilium/catalyst-queue/schema';
import { auditTo, createReader, pollStore } from '../src/host/queue';
import { startHost, type RunningHost } from '../src/host/serve';
import { createStore } from '../src/host/store';

/** Offline fixtures only: a board shaped like a real 300-PR board, with heavy PR facts. */
const dir = () => mkdtempSync(join(tmpdir(), 'reactor-perf-'));
const NOW = Date.parse('2026-12-24T00:00:00Z');
const facts = (i: number) => ({ url: `https://github.com/o/r/pull/${i}`, repo: 'o/r', number: i, title: `PR ${i}`, author: 'a', draft: false, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z', headOid: 'abc', headAt: '2026-12-02T00:00:00Z', body: 'x'.repeat(8000), labels: [], assignees: [], requested: [], reviews: Array.from({ length: 40 }, (_, k) => ({ id: k, body: 'y'.repeat(400) })), milestone: null, reviewDecision: '', mergeable: '', checks: [], threads: [], comments: [], files: [] });
const PRS = Array.from({ length: 300 }, (_, i) => ({ repo: 'o/r', meta: 'm', ci: 'c', facts: facts(i + 1), seenAt: NOW, checked: true }));
const state = (lastReadAt: number) => ({ v: 1, prs: PRS, repos: [{ name: 'o/r', nextAt: NOW + 60_000, checkedAt: NOW }], budget: {}, lastReadAt });
const total = (d: string) => readdirSync(d).reduce((n, f) => n + statSync(join(d, f)).size, 0);
const env = (d: string) => ({ REACTOR_POLL_FILE: join(d, 'poll.json') }) as NodeJS.ProcessEnv;

describe('poll state write budget', () => {
  // @req NFR:reactor/queue-feed/perf.state
  it('does not rewrite the PR facts when a read changed no PR, and the clock file stays small', () => {
    const d = dir();
    const p = new Poller({}, () => NOW);
    p.restore(state(NOW - 1000), NOW);
    const s = pollStore(env(d));
    s.save(p);
    const full = statSync(join(d, 'poll-state.json')).size;
    expect(full).toBeGreaterThan(2_000_000);
    // A mark in the facts file shows a rewrite.
    const mark = readFileSync(join(d, 'poll-state.json'), 'utf8');
    writeFileSync(join(d, 'poll-state.json'), `${mark} `);
    const before = statSync(join(d, 'poll-state.json')).mtimeMs;
    p.restore(state(NOW - 500), NOW);
    s.save(p);
    expect(statSync(join(d, 'poll-state.json')).size).toBe(full + 1);
    expect(statSync(join(d, 'poll-state.json')).mtimeMs).toBe(before);
    expect(statSync(join(d, 'poll-clock.json')).size).toBeLessThan(5_000);
  });

  // @req NFR:reactor/queue-feed/perf.state
  it('writes the facts again when a PR changed, and a restart reads facts and clock together', () => {
    const d = dir();
    const p = new Poller({}, () => NOW);
    p.restore(state(NOW - 1000), NOW);
    const s = pollStore(env(d));
    s.save(p);
    const next = state(NOW - 200);
    next.prs = [{ ...PRS[0]!, facts: { ...PRS[0]!.facts, title: 'Changed' } }, ...PRS.slice(1)];
    p.restore(next, NOW);
    s.save(p);
    const back = pollStore(env(d)).loadState() as ReturnType<typeof state>;
    expect(back.prs[0]!.facts.title).toBe('Changed');
    expect(back.lastReadAt).toBe(NOW - 200);
    expect(back.repos).toEqual(p.state().repos);
    expect(back.prs).toHaveLength(300);
  });

  // @req NFR:reactor/queue-feed/perf.state
  it('still reads the older single file of facts and clock', () => {
    const d = dir();
    writeFileSync(join(d, 'poll-state.json'), JSON.stringify(state(NOW - 7)));
    const back = pollStore(env(d)).loadState() as ReturnType<typeof state>;
    expect(back.lastReadAt).toBe(NOW - 7);
    expect(back.prs).toHaveLength(300);
  });

  // @req NFR:reactor/queue-feed/perf.budget
  it('writes at most 5 KB for a read of an unchanged board', () => {
    const d = dir();
    const p = new Poller({}, () => NOW);
    p.restore(state(NOW - 1000), NOW);
    const s = pollStore(env(d));
    s.save(p);
    const sizes = () => Object.fromEntries(readdirSync(d).map((f) => [f, statSync(join(d, f)).mtimeMs]));
    const was = sizes();
    p.restore(state(NOW - 10), NOW);
    s.save(p);
    const changed = Object.keys(sizes()).filter((f) => sizes()[f] !== was[f]);
    expect(changed.every((f) => statSync(join(d, f)).size < 5_000)).toBe(true);
    expect(total(d)).toBeGreaterThan(2_000_000);
  });
});

describe('queue answer', () => {
  let host: RunningHost | undefined;
  afterEach(async () => { await host?.close(); host = undefined; });
  const list: QueueList = { v: 1, at: '2026-12-24T00:00:00Z', user: 'me', rows: [], stalled: 0, hidden: 0 };
  const get = (h: RunningHost, headers: Record<string, string> = {}) => new Promise<{ status: number; etag?: string; bytes: number }>((ok) => {
    request({ host: '127.0.0.1', port: h.port, path: '/api/queue', headers }, (res) => { let n = 0; res.on('data', (c: Buffer) => { n += c.length; }); res.on('end', () => ok({ status: res.statusCode ?? 0, etag: res.headers.etag as string | undefined, bytes: n })); }).end();
  });

  // @req NFR:reactor/queue-feed/perf.queue.etag
  // @req NFR:reactor/queue-feed/perf.budget
  it('answers 304 with no body when the tag matches, and the full list when it changed', async () => {
    let cur = list;
    const store = createStore({ read: async () => cur, ttlMs: 60_000, now: Date.now });
    host = await startHost({ store, port: 0 });
    const a = await get(host);
    expect(a.status).toBe(200);
    expect(a.etag).toBeTruthy();
    const b = await get(host, { 'if-none-match': a.etag! });
    expect(b).toMatchObject({ status: 304, bytes: 0 });
    cur = { ...list, user: 'other' };
    await store.refresh();
    const c = await get(host, { 'if-none-match': a.etag! });
    expect(c.status).toBe(200);
  });
});

describe('queue answer at one revision', () => {
  let host: RunningHost | undefined;
  afterEach(async () => { await host?.close(); host = undefined; });
  const list: QueueList = { v: 1, at: '2026-12-24T00:00:00Z', user: 'me', rows: [], stalled: 0, hidden: 0 };
  const status = (h: RunningHost, headers: Record<string, string> = {}) => new Promise<{ status: number; etag?: string }>((ok) => {
    request({ host: '127.0.0.1', port: h.port, path: '/api/queue', headers }, (res) => { res.resume(); res.on('end', () => ok({ status: res.statusCode ?? 0, etag: res.headers.etag })); }).end();
  });
  // @req NFR:reactor/queue-feed/perf.queue.rev
  it('builds the overlay and the text once for a list at the same revision, and again after the revision moves', async () => {
    let builds = 0;
    let rev = 1;
    const store = createStore({ read: async () => list, ttlMs: 60_000, now: Date.now });
    host = await startHost({ store, port: 0, extras: { revision: () => rev, overlay: (l: QueueList) => { builds++; return { ...l, user: `me${rev}` }; } } as never });
    const a = await status(host);
    for (let i = 0; i < 5; i++) expect((await status(host, { 'if-none-match': a.etag! })).status).toBe(304);
    expect(builds).toBe(1);
    rev = 2;
    const c = await status(host, { 'if-none-match': a.etag! });
    expect(c.status).toBe(200);
    expect(builds).toBe(2);
  });
});

describe('store compare', () => {
  // @req NFR:reactor/queue-feed/perf.compare
  it('serializes a list once for the compare, not twice, per read', async () => {
    let n = 0;
    const spy = { toJSON() { n++; return { a: 1 }; } };
    const read = async () => ({ v: 1, at: 'x', user: 'u', rows: [], stalled: 0, hidden: 0, spy }) as unknown as QueueList;
    const s = createStore({ read, ttlMs: 0, now: Date.now });
    for (let i = 0; i < 5; i++) await s.refresh();
    // Each list is serialized once; the last one is kept for the next compare.
    expect(n).toBeLessThanOrEqual(5);
  });
});

describe('write log size', () => {
  // @req NFR:reactor/queue-feed/perf.audit
  it('rolls at the size cap and keeps at most 4 older files', () => {
    const d = dir();
    const file = join(d, 'write-log.jsonl');
    const audit = auditTo(file, 2_000);
    for (let i = 0; i < 400; i++) audit({ repo: 'o/r', number: i, step: 'edit context comment' });
    const names = readdirSync(d).sort();
    expect(names).toEqual(['write-log.jsonl', 'write-log.jsonl.1', 'write-log.jsonl.2', 'write-log.jsonl.3', 'write-log.jsonl.4']);
    expect(names.every((n) => statSync(join(d, n)).size < 2_200)).toBe(true);
    expect(readFileSync(file, 'utf8')).toContain('"number":399');
  });
});

describe('poll state compare', () => {
  // @req NFR:reactor/queue-feed/perf.compare.facts
  it('serializes a PR only when it changed, and gives the same text as a full serialize', () => {
    const p = new Poller({}, () => NOW);
    p.restore(state(NOW - 1000), NOW);
    const first = p.prsText();
    const rev = p.prsRev();
    expect(p.prsRev()).toBe(rev);
    expect(first).toBe(JSON.stringify(p.state().prs));
    const t = performance.now();
    let same = true;
    for (let i = 0; i < 20; i++) same &&= p.prsRev() === rev;
    const spent = performance.now() - t;
    expect(same).toBe(true);
    // 20 compares of a 12 MB board inside 200 ms: a full serialize takes 40 ms or more each.
    expect(spent).toBeLessThan(200);
    // The one in-place change the reader makes: a new checks list on a stored PR.
    (p.facts([])[0]!).checks = [{ name: 'build', state: 'fail' }] as never;
    expect(p.prsText()).not.toBe(first);
    expect(p.prsRev()).toBeGreaterThan(rev);
    expect(p.prsText()).toBe(JSON.stringify(p.state().prs));
  });

  // @req NFR:reactor/queue-feed/perf.compare.facts
  it('saves nothing for a read that changed no PR', () => {
    const d = dir();
    const p = new Poller({}, () => NOW);
    p.restore(state(NOW - 1000), NOW);
    const s = pollStore(env(d));
    s.save(p);
    writeFileSync(join(d, 'poll-state.json'), `${readFileSync(join(d, 'poll-state.json'), 'utf8')} `);
    const before = statSync(join(d, 'poll-state.json')).size;
    s.save(p);
    s.save(p);
    expect(statSync(join(d, 'poll-state.json')).size).toBe(before);
  });
});

describe('start', () => {
  // @req NFR:reactor/queue-feed/perf.start
  it('builds the reader without reading the saved PR facts, and has them when asked', () => {
    const d = dir();
    const poll = new Poller({}, () => NOW);
    poll.restore(state(NOW - 1000), NOW);
    pollStore(env(d)).save(poll);
    const reader = createReader(d, { HOME: d, REACTOR_POLL_FILE: join(d, 'poll.json'), REACTOR_CACHE_FILE: join(d, 'queue.json') } as NodeJS.ProcessEnv);
    expect(reader.restored()).toBe(false);
    expect(reader.polling().repos.map((r) => r.repo)).toEqual(['o/r']);
    expect(reader.restored()).toBe(true);
  });
});
