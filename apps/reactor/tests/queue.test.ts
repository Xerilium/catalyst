import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { tmpdir } from 'node:os';
import { autopilotLabelOf, CACHE_SHAPE, cacheFile, diskCache, exclusionGuard, policyFile } from '../src/host/queue';
import type { QueueList } from '@xerilium/catalyst-queue/schema';

describe('diskCache', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reactor-cache-'));
  const env = { REACTOR_CACHE_FILE: join(dir, 'sub', 'queue.json') };
  const list = { v: 1 as const, at: '2026-12-03T00:00:00Z', user: 'u', rows: [], pendingLive: [], stalled: 0, hidden: 0 };
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  // @req FR:reactor/queue-feed/fresh.cache.disk.shape.version
  it('keeps the rows of an older row shape visible, stale, without the cut test steps', () => {
    const row = { url: 'https://github.com/o/r/pull/1', repo: 'o/r', number: 1, title: 't', action: 'sweep', reason: 'r', minutes: 3, collection: 'o' };
    const old = { ...list, rows: [{ ...row, detail: { steps: ['FTK hub, last month: Coverage is 2.5% with the…'], flags: ['live'] } }] };
    mkdirSync(join(dir, 'sub'), { recursive: true });
    writeFileSync(env.REACTOR_CACHE_FILE, JSON.stringify(old));
    const seed = diskCache(env).seed;
    expect(seed?.stale).toBe(true);
    expect(seed?.rows).toHaveLength(1);
    expect(seed?.rows[0]?.detail).toEqual({ flags: ['live'] });
    // The list of the current shape is not stale.
    writeFileSync(env.REACTOR_CACHE_FILE, JSON.stringify({ ...list, shape: CACHE_SHAPE, rows: [row] }));
    expect(diskCache(env).seed?.stale).toBeUndefined();
    rmSync(env.REACTOR_CACHE_FILE, { force: true });
  });
  // @req FR:reactor/queue-feed/fresh.cache.disk.start
  it('hands the saved list back on the next start', () => {
    expect(diskCache(env).seed).toBeUndefined();
    diskCache(env).save(list);
    expect(diskCache(env).seed).toEqual(list);
  });
  // @req FR:reactor/queue-feed/fresh.cache.disk.start
  it('keeps a saved board with group rows', () => {
    const row = { url: 'u', repo: 'o/r', number: 1, title: 't', reason: 'r', minutes: 0, collection: 'o' };
    const board = { ...list, rows: (['review', 'sweep', 'wait'] as const).map((action) => ({ ...row, action })) };
    diskCache(env).save(board);
    expect(diskCache(env).seed).toEqual(board);
  });
  // @req FR:reactor/queue-feed/fresh.cache.disk.shape
  it('ignores a saved file that is not a queue', () => {
    const bad = [{}, [], 'x', null, { ...list, rows: {} }, { ...list, hidden: '0' }, { ...list, user: 1 }, { ...list, pendingLive: [1] }, { ...list, rows: [{ url: 'u' }] }, { ...list, unread: 'x' }, { ...list, limitedUntil: 5 }];
    for (const b of bad) { mkdirSync(join(dir, 'sub'), { recursive: true }); writeFileSync(cacheFile(env), JSON.stringify(b)); expect(diskCache(env).seed, JSON.stringify(b)).toBeUndefined(); }
    writeFileSync(cacheFile(env), '{not json');
    expect(diskCache(env).seed).toBeUndefined();
  });
  // @req FR:reactor/queue-feed/fresh.cache.disk.shape
  // @req FR:reactor/queue/list.action.set
  it('ignores a saved list with an action outside the allowed set', () => {
    const row = { url: 'u', repo: 'o/r', number: 1, title: 't', action: 'approve', reason: 'r', minutes: 3, collection: 'o' };
    mkdirSync(join(dir, 'sub'), { recursive: true });
    writeFileSync(cacheFile(env), JSON.stringify({ ...list, shape: CACHE_SHAPE, rows: [{ ...row, action: 'merge' }] }));
    expect(diskCache(env).seed).toBeUndefined();
    writeFileSync(cacheFile(env), JSON.stringify({ ...list, shape: CACHE_SHAPE, rows: [row] }));
    expect(diskCache(env).seed?.rows).toHaveLength(1);
  });
  // @req FR:reactor/queue/groups.tree.legacy
  it('reads the groups of an older saved list as the approved leaves', () => {
    const row = { url: 'u', repo: 'o/r', number: 1, title: 't', action: 'sweep', reason: 'r', minutes: 3, collection: 'o' };
    mkdirSync(join(dir, 'sub'), { recursive: true });
    writeFileSync(cacheFile(env), JSON.stringify({ ...list, shape: CACHE_SHAPE, rows: [{ ...row, group: 'waiting-other' }, { ...row, number: 2, group: 'waiting-gate' }, { ...row, number: 3, group: 'pending', detail: { subject: 's', queued: { sub: 'merge' } } }, { ...row, number: 4, group: 'waiting' }] }));
    const rows = diskCache(env).seed!.rows;
    expect(rows.map((r) => r.group)).toEqual(['changes', 'pending', 'pending', 'waiting']);
    expect(rows[2]!.detail!.queued).toMatchObject({ sub: 'update', merge: true });
  });
  // @req FR:reactor/queue-feed/fresh.cache.disk.atomic.clean
  it('removes temp files an earlier run left, and the temp file of a failed save', () => {
    mkdirSync(join(dir, 'sub'), { recursive: true });
    // A process that has exited, so its pid is free.
    const dead = spawnSync(process.execPath, ['-e', '']).pid;
    writeFileSync(`${cacheFile(env)}.${dead}.tmp`, 'part');
    writeFileSync(join(dir, 'sub', 'other.tmp'), 'keep');
    const c = diskCache(env);
    expect(readdirSync(join(dir, 'sub')).sort()).toEqual(['other.tmp', 'queue.json']);
    // A save that cannot rename leaves nothing behind: the target is a directory.
    const bad = { REACTOR_CACHE_FILE: join(dir, 'blocked') };
    mkdirSync(join(dir, 'blocked'), { recursive: true });
    expect(() => diskCache(bad).save(list)).toThrow();
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    c.save(list);
    rmSync(join(dir, 'sub', 'other.tmp'));
  });
  // @req FR:reactor/queue-feed/fresh.cache.disk.atomic
  it('writes through a temp file renamed into place, leaving no stray file', () => {
    diskCache(env).save(list);
    diskCache(env).save({ ...list, hidden: 4 });
    expect(readdirSync(join(dir, 'sub'))).toEqual(['queue.json']);
    expect(diskCache(env).seed?.hidden).toBe(4);
  });
  // @req FR:reactor/queue-feed/fresh.cache.disk.token
  it('saves a file with no token', () => {
    process.env.GITHUB_TOKEN = 'ghp_secret_value';
    try { diskCache(env).save(list); } finally { delete process.env.GITHUB_TOKEN; }
    expect(readFileSync(cacheFile(env), 'utf8')).not.toMatch(/ghp_|token/i);
  });
});

describe('policyFile', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reactor-policy-'));
  const app = join(dir, 'a', 'b', 'app');
  mkdirSync(app, { recursive: true });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  // @req FR:reactor/queue-feed/fresh.config
  it('takes the policy file from REACTOR_QUEUE_CONFIG', () => expect(policyFile({ REACTOR_QUEUE_CONFIG: join('x', 'p.json') }, app)).toBe(join('x', 'p.json')));
  // @req FR:reactor/queue-feed/fresh.config.user
  it('falls back to .xe/config/reactor.json in the home folder of the user', () => {
    const home = join(dir, 'home');
    expect(policyFile({}, app, home)).toBeUndefined();
    mkdirSync(join(home, '.xe', 'config'), { recursive: true });
    writeFileSync(join(home, '.xe', 'config', 'reactor.json'), '{}');
    expect(policyFile({}, app, home)).toBe(join(home, '.xe', 'config', 'reactor.json'));
  });
  // @req FR:reactor/queue-feed/fresh.config.user
  it('reads one file only: a project .xe/config/reactor.json above the app is not looked up', () => {
    mkdirSync(join(dir, 'a', '.xe', 'config'), { recursive: true });
    writeFileSync(join(dir, 'a', '.xe', 'config', 'reactor.json'), '{}');
    expect(policyFile({}, join(dir, 'a', 'b', 'app'), join(dir, 'nohome'))).toBeUndefined();
  });
  // @req FR:reactor/queue-feed/fresh.config.path
  it('builds paths with node:path only', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'host', 'queue.ts'), 'utf8');
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(code).not.toMatch(/['"`]~|\+\s*['"`]\/|['"`]\\\\/);
  });
});

describe('autopilotLabelOf', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rx-ap-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  /** @req FR:reactor/sweep-driver/merge */
  it('reads queue.label.autopilot, else the policy default', () => {
    const set = join(dir, 'set.json');
    writeFileSync(set, JSON.stringify({ 'queue.label.autopilot': 'Ship it' }));
    expect(autopilotLabelOf({ REACTOR_QUEUE_CONFIG: set }, dir)).toBe('Ship it');
    expect(autopilotLabelOf({ REACTOR_QUEUE_CONFIG: join(dir, 'none.json') }, dir)).toBe('Status: 🤖 Autopilot');
    const bad = join(dir, 'bad.json');
    writeFileSync(bad, '{');
    expect(autopilotLabelOf({ REACTOR_QUEUE_CONFIG: bad }, dir)).toBe('Status: 🤖 Autopilot');
  });
});

describe('package rules', () => {
  it('source never imports Genesis directly', () => {
    for (const dir of ['src/host', 'src/renderer', 'electron']) {
      for (const f of readdirSync(join(__dirname, '..', dir), { recursive: true }).map(String).filter((n) => /\.tsx?$/.test(n))) expect(readFileSync(join(__dirname, '..', dir, f), 'utf8'), f).not.toMatch(/@xerilium\/genesis-/);
    }
  });
  // @req FR:reactor/github-connection/auth.token
  // @req FR:reactor/github-connection/auth.token.private
  it('the host reads auth only through the PR library', () => {
    expect(readFileSync(join(__dirname, '..', 'src', 'host', 'queue.ts'), 'utf8')).not.toMatch(/GITHUB_TOKEN|auth token/);
  });
});

describe('exclusion guard', () => {
  // @req FR:reactor/queue-feed/fresh.exclude.saved
  it('removes a saved row of a repo the policy file excludes now, and keeps the list when the file is bad', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rx-ex-'));
    const file = join(dir, 'reactor.json');
    const row = (repo: string, i: number) => ({ url: `https://github.com/${repo}/pull/${i}`, repo, number: i, title: 't', action: 'approve' as const, reason: 'r', minutes: 3, collection: 'o' });
    const l: QueueList = { v: 1, at: 'x', user: 'u', rows: [row('o/keep', 1), row('o/gone', 2)], pendingLive: [], stalled: 0, hidden: 0 };
    const env = { REACTOR_QUEUE_CONFIG: file } as NodeJS.ProcessEnv;
    writeFileSync(file, JSON.stringify({ 'queue.ignore': 'o/gone' }));
    expect(exclusionGuard(dir, env)(l).rows.map((r) => r.repo)).toEqual(['o/keep']);
    writeFileSync(file, JSON.stringify({ 'queue.exclude-repos': 'o/*' }));
    expect(exclusionGuard(dir, env)(l).rows).toEqual([]);
    writeFileSync(file, '{ nope');
    expect(exclusionGuard(dir, env)(l)).toBe(l);
  });
});
