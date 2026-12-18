import { describe, expect, it } from 'vitest';
import { createPreflight, invalidLimits } from '../src/host/driver/preflight';
import type { Proc } from '../src/host/driver/safety';

/** A scripted `claude`: no process starts. */
const proc = (o: { found?: boolean; signed?: boolean } = {}): Proc => async (_c, args) => {
  const { found = true, signed = true } = o;
  if (!found) return { code: 127, out: '' };
  if (args[0] === 'auth') return { code: signed ? 0 : 1, out: JSON.stringify({ loggedIn: signed, authMethod: signed ? 'claude.ai' : 'none', ...(signed ? { email: 'me@example.com' } : {}) }) };
  return { code: 0, out: '2.1.0 (Claude Code)' };
};

describe('preflight', () => {
  // @req FR:reactor/sweep-driver/preflight.check
  it('passes when claude is found, signed in, and the limits are valid', async () => {
    const p = await createPreflight({ proc: proc(), values: () => ({ 'queue.agent.maxSessions': '4' }) })();
    expect(p.ok).toBe(true);
    expect(p.checks.map((c) => [c.id, c.ok])).toEqual([['claude', true], ['auth', true], ['limits', true]]);
  });
  // @req FR:reactor/sweep-driver/view.agent
  it('answers the email of the signed-in account, and none when signed out', async () => {
    expect((await createPreflight({ proc: proc(), values: () => ({}) })()).email).toBe('me@example.com');
    expect((await createPreflight({ proc: proc({ signed: false }), values: () => ({}) })()).email).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/verify.proof.drop
  it('answers the version of Claude Code, so a change of runner drops the proof', async () => {
    expect((await createPreflight({ proc: proc(), values: () => ({}) })()).version).toBe('2.1.0 (Claude Code)');
    expect((await createPreflight({ proc: proc({ found: false }), values: () => ({}) })()).version).toBeUndefined();
  });
  // @req FR:reactor/sweep-driver/preflight.check
  it('fails when claude is not found, and does not ask who is signed in', async () => {
    let asked = 0;
    const p = await createPreflight({ proc: async (c, a, e) => { if (a[0] === 'auth') asked++; return proc({ found: false })(c, a, e); }, values: () => ({}) })();
    expect(p.ok).toBe(false);
    expect(p.checks.find((c) => c.id === 'claude')).toMatchObject({ ok: false, reason: expect.stringContaining('not found') });
    expect(p.checks.find((c) => c.id === 'auth')!.ok).toBe(false);
    expect(asked).toBe(0);
  });
  // @req FR:reactor/sweep-driver/preflight.check
  it('fails when claude is not signed in, even when the command exits with 0 and no JSON', async () => {
    expect((await createPreflight({ proc: proc({ signed: false }), values: () => ({}) })()).checks.find((c) => c.id === 'auth')).toMatchObject({ ok: false });
    const junk: Proc = async (_c, a) => ({ code: 0, out: a[0] === 'auth' ? 'nope' : 'v' });
    expect((await createPreflight({ proc: junk, values: () => ({}) })()).ok).toBe(false);
  });
  // @req FR:reactor/sweep-driver/preflight.check
  it('fails on a saved limit that is not valid, and names the key', async () => {
    expect(invalidLimits({ 'queue.agent.maxSessions': '0', 'queue.agent.cpu': '50/70', 'queue.agent.mem': '85/70', 'queue.agent.maxRetries': '9', 'queue.agent.maxServers': '' })).toEqual(['queue.agent.maxSessions', 'queue.agent.maxRetries', 'queue.agent.cpu']);
    // @req FR:reactor/sweep-driver/governor.near
    expect(invalidLimits({ 'queue.driver.nearPercent': '40' })).toEqual(['queue.driver.nearPercent']);
    expect(invalidLimits({ 'queue.driver.nearPercent': '75' })).toEqual([]);
    const p = await createPreflight({ proc: proc(), values: () => ({ 'queue.agent.maxSessions': '99' }) })();
    expect(p.ok).toBe(false);
    expect(p.checks.find((c) => c.id === 'limits')!.reason).toContain('queue.agent.maxSessions');
  });
  // @req FR:reactor/sweep-driver/preflight.check.legacy
  it('has no Sweep Manager check', async () => {
    const p = await createPreflight({ proc: proc(), values: () => ({ 'queue.agent.manager.repo': '/f' }) })();
    expect(p.checks.map((c) => c.id)).toEqual(['claude', 'auth', 'limits']);
  });
});
