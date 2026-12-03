import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { tmpdir } from 'node:os';
import { cacheFile, diskCache, policyFile } from '../src/host/queue';

describe('diskCache', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reactor-cache-'));
  const env = { REACTOR_CACHE_FILE: join(dir, 'sub', 'queue.json') };
  const list = { v: 1 as const, at: '2026-12-03T00:00:00Z', user: 'u', rows: [], pendingLive: [], stalled: 0, hidden: 0 };
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  // @req FR:reactor/app/fresh.cache.disk.start
  it('hands the saved list back on the next start', () => {
    expect(diskCache(env).seed).toBeUndefined();
    diskCache(env).save(list);
    expect(diskCache(env).seed).toEqual(list);
  });
  // @req FR:reactor/app/fresh.cache.disk.token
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
  // @req FR:reactor/app/arch.adapter
  it('source never imports Genesis directly', () => {
    for (const dir of ['src/host', 'src/renderer', 'electron']) {
      for (const f of readdirSync(join(__dirname, '..', dir))) expect(readFileSync(join(__dirname, '..', dir, f), 'utf8'), f).not.toMatch(/@xerilium\/genesis-/);
    }
  });
  // @req FR:reactor/queue/trust.auth
  // @req FR:reactor/queue/trust.auth.private
  it('the host reads auth only through the PR library', () => {
    expect(readFileSync(join(__dirname, '..', 'src', 'host', 'queue.ts'), 'utf8')).not.toMatch(/GITHUB_TOKEN|auth token/);
  });
});
