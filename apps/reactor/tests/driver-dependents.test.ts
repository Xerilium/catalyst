import { describe, expect, it } from 'vitest';
import type { QueueFacts } from '@xerilium/catalyst-queue/schema';
import { createDependents, NATIVE_PER_PASS } from '../src/host/driver/dependents';

const pr = (n: number, o: Partial<QueueFacts> & { open?: boolean } = {}): QueueFacts => ({ repo: 'o/r', number: n, body: '', threads: [], reviews: [], ...o } as unknown as QueueFacts);
const held = [{ resolved: false, lastAuthor: 'x', lastBody: 'y' }] as never;

function rig(facts: QueueFacts[], over: { native?: Record<string, { repo: string; number: number; source: 'github' }[]>; open?: Record<string, boolean> } = {}) {
  let t = 1_000_000;
  const reads: string[] = []; const requeued: string[] = []; const notes: string[] = []; const logs: string[] = [];
  const x = createDependents({
    facts: () => facts,
    native: async (repo, n) => { reads.push(`${repo}#${n}`); return over.native?.[`${repo}#${n}`] ?? []; },
    open: async (repo, n) => over.open?.[`${repo}#${n}`],
    requeue: (k) => requeued.push(k), now: () => t, log: (e) => logs.push(e),
  });
  return { x, reads, requeued, notes, logs, advance: (ms: number) => { t += ms; }, tick: () => x.tick((e) => notes.push(e.what)) };
}

// @req FR:reactor/sweep-driver/depends
describe('PR-to-PR dependencies', () => {
  it('reads the native list of a held PR and names the gate and the blocker boost', async () => {
    const r = rig([pr(32, { threads: held }), pr(57)], { native: { 'o/r#32': [{ repo: 'o/r', number: 57, source: 'github' }] } });
    await r.tick();
    expect(r.x.gateOf('o/r#32')).toBe('PR 57');
    expect(r.x.unblocks('o/r#57')).toEqual(['o/r#32']);
    expect(r.x.gateOf('o/r#57')).toBeUndefined();
  });
  it('reads the body lines with no call, and reads the native list at most once in ten minutes and five a pass', async () => {
    const r = rig([pr(1, { body: 'Depends on #2' }), pr(2), ...Array.from({ length: 8 }, (_, i) => pr(10 + i, { threads: held }))]);
    await r.tick();
    expect(r.x.gateOf('o/r#1')).toBe('PR 2');
    expect(r.reads).toHaveLength(NATIVE_PER_PASS);
    await r.tick();
    expect(r.reads).toHaveLength(8);
    r.advance(11 * 60_000);
    await r.tick();
    expect(r.reads.length).toBeGreaterThan(8);
  });
  it('takes the PRs the AI pass names, and clears them when the report names none', async () => {
    const r = rig([pr(32), pr(57)]);
    r.x.fromAi('o/r#32', [{ repo: 'o/r', number: 57 }]);
    await r.tick();
    expect(r.x.gateOf('o/r#32')).toBe('PR 57');
    r.x.fromAi('o/r#32', []);
    await r.tick();
    expect(r.x.gateOf('o/r#32')).toBeUndefined();
  });
  it('queues the dependent at once when its blocker merges or closes, with one History entry', async () => {
    const facts = [pr(32, { body: 'Blocked by #57' }), pr(57)];
    const r = rig(facts, { open: { 'o/r#57': false } });
    await r.tick();
    expect(r.x.gateOf('o/r#32')).toBe('PR 57');
    facts.splice(1, 1);
    await r.tick();
    expect(r.x.gateOf('o/r#32')).toBeUndefined();
    expect(r.requeued).toEqual(['o/r#32']);
    expect(r.notes).toEqual(['Queued: PR 57 merged or closed']);
  });
  it('ignores a cycle, with a log line', async () => {
    const r = rig([pr(1, { body: 'Depends on #2' }), pr(2, { body: 'Depends on #1' })]);
    await r.tick();
    expect(r.x.gateOf('o/r#1')).toBeUndefined();
    expect(r.x.gateOf('o/r#2')).toBeUndefined();
    expect(r.logs).toContain('driver.depends.cycle');
  });
});

