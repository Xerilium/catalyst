import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SETTING_KEYS } from '@xerilium/catalyst-queue/settings';
import { cloudRoot, defaultCloudDir } from '../src/host/driver/cloud-dir';
import { baseDir } from '../src/host/driver/executor-cloud';
import { quotaOf } from '../src/host/driver/quota';

describe('cloud folder', () => {
  // @req FR:reactor/sweep-driver/cloud.dir
  it('defaults to the cloud folder of Reactor, takes an absolute path or ~, and ignores a relative one', () => {
    expect(cloudRoot({})).toBe(defaultCloudDir());
    expect(defaultCloudDir().endsWith('cloud')).toBe(true);
    expect(cloudRoot({ 'queue.agent.cloudDir': join(homedir(), 'x', 'clouds') })).toBe(join(homedir(), 'x', 'clouds'));
    expect(cloudRoot({ 'queue.agent.cloudDir': '~/work/cloud' })).toBe(join(homedir(), 'work', 'cloud'));
    expect(cloudRoot({ 'queue.agent.cloudDir': 'relative/dir' })).toBe(defaultCloudDir());
    expect(cloudRoot({ 'queue.agent.cloudDir': '  ' })).toBe(defaultCloudDir());
  });
  // @req FR:reactor/sweep-driver/cloud.dir
  it('puts the base clone of a repo under the folder, and the setting is saved by the Settings page', () => {
    expect(baseDir('o/r', { 'queue.agent.cloudDir': '~/c' })).toBe(join(homedir(), 'c', 'o', 'r'));
    expect(baseDir('o/r')).toBe(join(defaultCloudDir(), 'o', 'r'));
    expect(SETTING_KEYS).toContain('queue.agent.cloudDir');
  });
});

describe('quota detail', () => {
  const now = Date.parse('2026-12-19T12:00:00Z');
  const reset = new Date(now + 20 * 60_000).toISOString();
  // @req FR:reactor/sweep-driver/view.quota.detail
  it('says what hit, the request counts and the reset time', () => {
    const q = quotaOf({ budget: { core: { remaining: 12, limit: 5000, resetAt: reset }, graphql: { remaining: 4000, limit: 5000, resetAt: reset } } }, now)!;
    expect(q).toMatchObject({ resetAt: reset, resource: 'core', remaining: 12, limit: 5000 });
    expect(q.detail).toMatch(/GitHub REST requests: 12 of 5000 left\. Reactor waits to read until .+, when the limit resets\./);
  });
  // @req FR:reactor/sweep-driver/view.quota.severity
  it('is a warning when the reset is near and the quota was not hit before, and critical when the reset is over 15 minutes away or it was hit again within the hour', () => {
    const near = new Date(now + 40_000).toISOString();
    expect(quotaOf({ budget: {}, heldUntil: near }, now)?.severity).toBe('warn');
    expect(quotaOf({ budget: {}, heldUntil: near }, now, 1)?.severity).toBe('critical');
    expect(quotaOf({ budget: {}, heldUntil: reset }, now)?.severity).toBe('critical');
    expect(quotaOf({ budget: { search: { remaining: 0, limit: 30, resetAt: near } } }, now)?.severity).toBe('warn');
  });
  it('answers a held read with no count, and nothing for a healthy or an expired quota', () => {
    expect(quotaOf({ budget: {}, heldUntil: reset }, now)?.detail).toMatch(/^GitHub allows few requests\./);
    expect(quotaOf({ budget: { core: { remaining: 4000, limit: 5000, resetAt: reset } } }, now)).toBeUndefined();
    expect(quotaOf({ budget: { core: { remaining: 1, limit: 5000, resetAt: new Date(now - 1000).toISOString() } } }, now)).toBeUndefined();
  });
});
