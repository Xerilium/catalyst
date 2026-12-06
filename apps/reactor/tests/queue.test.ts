import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { tmpdir } from 'node:os';
import { cacheFile, diskCache, policyFile } from '../src/host/queue';

describe('diskCache', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reactor-cache-'));
  const env = { REACTOR_CACHE_FILE: join(dir, 'sub', 'queue.json') };
  const list = { v: 1 as const, at: '2026-12-03T00:00:00Z', user: 'u', rows: [], pendingLive: [], stalled: 0, hidden: 0 };
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  // @req FR:reactor/queue-feed/fresh.cache.disk.start
  it('hands the saved list back on the next start', () => {
    expect(diskCache(env).seed).toBeUndefined();
    diskCache(env).save(list);
    expect(diskCache(env).seed).toEqual(list);
  });
  // @req FR:reactor/queue-feed/fresh.cache.disk.shape
  it('ignores a saved file that is not a queue', () => {
    const bad = [{}, [], 'x', null, { ...list, rows: {} }, { ...list, hidden: '0' }, { ...list, user: 1 }, { ...list, pendingLive: [1] }, { ...list, rows: [{ url: 'u' }] }, { ...list, unread: 'x' }, { ...list, limitedUntil: 5 }];
    for (const b of bad) { mkdirSync(join(dir, 'sub'), { recursive: true }); writeFileSync(cacheFile(env), JSON.stringify(b)); expect(diskCache(env).seed, JSON.stringify(b)).toBeUndefined(); }
    writeFileSync(cacheFile(env), '{not json');
    expect(diskCache(env).seed).toBeUndefined();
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
  it('takes the policy file from REACTOR_QUEUE_CONFIG', () => expect(policyFile({ REACTOR_QUEUE_CONFIG: '/x.json' })).toBe('/x.json'));
});

describe('package rules', () => {
  it('source never imports Genesis directly', () => {
    for (const dir of ['src/host', 'src/renderer', 'electron']) {
      for (const f of readdirSync(join(__dirname, '..', dir))) expect(readFileSync(join(__dirname, '..', dir, f), 'utf8'), f).not.toMatch(/@xerilium\/genesis-/);
    }
  });
  // @req FR:reactor/github-connection/auth.token
  // @req FR:reactor/github-connection/auth.token.private
  it('the host reads auth only through the PR library', () => {
    expect(readFileSync(join(__dirname, '..', 'src', 'host', 'queue.ts'), 'utf8')).not.toMatch(/GITHUB_TOKEN|auth token/);
  });
});
