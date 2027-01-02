import { timeText } from '../src/format';
import { describe, expect, it } from 'vitest';
import type { DriverView } from '../src/capacity';
import { causesOf, diskTone } from '../src/sweepCause';

const view = (over: Partial<DriverView> = {}): DriverView => ({ enabled: true, state: 'running', capacity: { meters: [{ kind: 'sessions', used: 1, limit: 3 }], binding: 'sessions' }, ...over } as DriverView);
const NOW = Date.parse('2026-12-23T10:00:00Z');

// @req FR:reactor/sweep-driver/status.banner
describe('sweep causes', () => {
  it('is empty while the state is normal', () => expect(causesOf(view(), NOW)).toEqual([]));
  // @req FR:reactor/sweep-driver/status.banner.cause
  it('says no network in red, with no action, from the host cause and never a vague label', () => {
    const [c] = causesOf(view({ state: 'waiting', reason: 'a systemic cause holds runs', holdCause: { code: 'network', text: 'x' } }), NOW);
    expect(c).toEqual({ id: 'network', tone: 'error', text: 'No network. Reactor tries again when it is back.' });
    expect(JSON.stringify(causesOf(view({ state: 'waiting', holdCause: { code: 'network', text: 'x' } }), NOW))).not.toMatch(/systemic/);
  });
  it('says the GitHub rate limit in yellow with the minutes left', () => {
    const [c] = causesOf(view({ quota: { resetAt: new Date(NOW + 11 * 60_000).toISOString(), severity: 'warning' } as never }), NOW);
    expect(c).toMatchObject({ id: 'github-limit', tone: 'warn', text: `GitHub rate limit reached. Retrying at ${timeText(NOW + 11 * 60_000)}.` });
    expect(c!.cta).toBeUndefined();
  });
  /** @req FR:reactor/sweep-driver/status.banner.cause */
  it('names a time that never looks past, and says the limit once', () => {
    const at = (ms: number) => causesOf(view({ state: 'waiting', holdCause: { code: 'github-limit', text: 'GitHub rate limit reached. Retrying when it resets.' }, quota: { resetAt: new Date(NOW + ms).toISOString(), severity: 'warning' } as never }), NOW).filter((c) => c.id === 'github-limit').map((c) => c.text);
    const says = (ms: number) => [`GitHub rate limit reached. Retrying at ${timeText(ms)}.`];
    const minute = Math.floor(NOW / 60_000) * 60_000;
    expect(at(minute + 59_000 - NOW)).toEqual(says(minute + 60_000));
    expect(at(-5_000)).toEqual(says(minute + 60_000));
    expect(at(5 * 60_000)).toEqual(says(NOW + 5 * 60_000));
  });
  it('says paused with a Resume action', () => {
    expect(causesOf(view({ state: 'paused' }), NOW)[0]).toMatchObject({ id: 'paused', text: 'Paused.', cta: { label: 'Resume', action: 'resume' } });
  });
  // @req FR:reactor/sweep-driver/status.banner.disk
  it('says the disk is almost full from 90% and critical from 97%, with an Open storage action', () => {
    const vol = (u: number) => ({ workspace: { volume: { usedMB: u, totalMB: 100 } } }) as never;
    expect(causesOf(view(vol(89)), NOW)).toEqual([]);
    expect(causesOf(view(vol(92)), NOW)[0]).toMatchObject({ id: 'disk', tone: 'warn', text: 'Disk almost full.', cta: { label: 'Open storage', action: 'storage' } });
    expect(causesOf(view(vol(98)), NOW)[0]).toMatchObject({ tone: 'error' });
    expect([diskTone(89), diskTone(90), diskTone(96.9), diskTone(97)]).toEqual(['ok', 'warn', 'warn', 'error']);
  });
  // @req FR:reactor/sweep-driver/status.banner.order
  it('lists the most severe cause first: red before yellow', () => {
    const c = causesOf(view({ state: 'paused', quota: { resetAt: new Date(NOW + 60_000).toISOString() } as never, workspace: { volume: { usedMB: 98, totalMB: 100 } } as never }), NOW);
    expect(c.map((x) => x.id)).toEqual(['disk', 'github-limit', 'paused']);
  });
});
