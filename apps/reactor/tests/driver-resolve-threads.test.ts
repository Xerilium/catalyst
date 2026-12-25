import { describe, expect, it } from 'vitest';
import type { QueueFacts } from '@xerilium/catalyst-queue/schema';
import { createThreadResolver, RESOLVE_EVERY_MS, RESOLVE_MAX } from '../src/host/driver/resolve-threads';

const MARK = '<!-- catalyst:comment v=1 kind=Review severity=Blocker by=Claude -->';
const th = (id: string, o: Record<string, unknown> = {}) => ({ nodeId: id, resolved: false, lastAuthor: 'owner', lastBody: '', comments: [{ author: 'owner', body: MARK }, { author: 'owner', body: 'Fixed in abc1234' }], ...o });
const pr = (n: number, threads: unknown[]): QueueFacts => ({ repo: 'o/r', number: n, headOid: 'head', threads } as unknown as QueueFacts);

function rig(facts: QueueFacts[], over: { enabled?: boolean; ancestor?: boolean } = {}) {
  let t = 1_000_000;
  const writes: string[] = [];
  const checks: string[] = [];
  const recorded: { what: string }[] = [];
  const r = createThreadResolver({
    facts: () => facts, eligible: () => true, enabled: () => over.enabled ?? true, user: () => 'owner',
    resolve: async (_repo, n, id) => { writes.push(`${n}:${id}`); },
    inHistory: async (_repo, sha) => { checks.push(sha); return over.ancestor ?? true; },
    now: () => t, log: () => undefined,
  });
  return { r, writes, checks, recorded, advance: (ms: number) => { t += ms; }, tick: () => r.tick((e) => recorded.push(e)) };
}

// @req FR:reactor/sweep-driver/resolve.threads
describe('the step that resolves answered threads', () => {
  it('resolves a thread whose commit is in the history, and writes one History entry', async () => {
    const x = rig([pr(57, [th('T1'), th('T2')])]);
    expect(await x.tick()).toBe(2);
    expect(x.writes).toEqual(['57:T1', '57:T2']);
    expect(x.checks).toEqual(['abc1234']);
    expect(x.recorded.map((e) => e.what)).toEqual(['Resolved 2 answered threads']);
  });
  it('leaves a thread whose commit is not in the history', async () => {
    const x = rig([pr(57, [th('T1')])], { ancestor: false });
    expect(await x.tick()).toBe(0);
    expect(x.writes).toEqual([]);
  });
  it('resolves an outdated thread without asking for the history', async () => {
    const x = rig([pr(57, [th('T1', { outdated: true })])]);
    expect(await x.tick()).toBe(1);
    expect(x.checks).toEqual([]);
  });
  it('does nothing when the setting is off, and keeps the gap between passes', async () => {
    const off = rig([pr(1, [th('T1')])], { enabled: false });
    expect(await off.tick()).toBe(0);
    const on = rig([pr(1, [th('T1')]), pr(2, [th('T2')])]);
    expect(await on.tick()).toBe(2);
    expect(await on.tick()).toBe(0);
    on.advance(RESOLVE_EVERY_MS);
    expect(await on.tick()).toBe(0);
    expect(on.writes).toHaveLength(2);
  });
  it('resolves at most one batch a pass, and never a thread another person started', async () => {
    const many = Array.from({ length: RESOLVE_MAX + 5 }, (_, i) => th(`T${i}`));
    const x = rig([pr(1, many)]);
    expect(await x.tick()).toBe(RESOLVE_MAX);
    const y = rig([pr(2, [th('H', { comments: [{ author: 'roland', body: 'please fix' }, { author: 'owner', body: 'Fixed in abc1234' }] })])]);
    expect(await y.tick()).toBe(0);
  });
});
