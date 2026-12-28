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
  // @req FR:reactor/sweep-driver/depends.read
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
  // @req FR:reactor/sweep-driver/depends.stack
  it('makes a stacked PR wait on the one below it', async () => {
    const r = rig([pr(1, { headRef: 'feature/one' }), pr(11, { baseRef: 'feature/one' })]);
    await r.tick();
    expect(r.x.gateOf('o/r#11')).toBe('PR 1');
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
  // @req FR:reactor/sweep-driver/depends.cycle
  it('ignores a cycle, with a log line', async () => {
    const r = rig([pr(1, { body: 'Depends on #2' }), pr(2, { body: 'Depends on #1' })]);
    await r.tick();
    expect(r.x.gateOf('o/r#1')).toBeUndefined();
    expect(r.x.gateOf('o/r#2')).toBeUndefined();
    expect(r.logs).toContain('driver.depends.cycle');
  });
});


// @req FR:reactor/sweep-driver/depends
// @req FR:reactor/sweep-driver/depends.boost
describe('dependencies end to end', () => {
  it('holds the blocked PR out of the worklist, names the blocker as the one that unblocks it, and queues the dependent when the blocker merges', async () => {
    const { createScheduler } = await import('../src/host/driver/scheduler');
    const row = (n: number) => ({ url: `https://github.com/o/r/pull/${n}`, repo: 'o/r', number: n, title: `PR ${n}`, action: 'sweep', reason: '', minutes: 0, collection: '', group: 'sweep', detail: { subject: `PR ${n}`, updatedAt: '2026-12-17T09:00:00Z' } }) as never;
    let rows: { number: number }[] = [row(32) as never, row(57) as never];
    const facts = [pr(32, { body: 'Depends on #57' }), pr(57)];
    const t = Date.UTC(2026, 11, 17, 10);
    let dep: ReturnType<typeof createDependents>;
    const s = createScheduler({
      values: () => ({ 'queue.agent.auto': 'true' }), paused: () => false,
      board: () => ({ v: 1, at: '2026-12-17T10:00:00Z', user: 'u', rows, stalled: 0, hidden: 0 }) as never,
      busy: () => false, plan: async (key, kind) => ({ repoClass: 'other', command: `/catalyst:pr-${kind} ${key.split('#')[1]}` }),
      waitsOn: (k) => dep.gateOf(k), now: () => t, log: () => undefined,
    });
    dep = createDependents({ facts: () => facts.filter((f) => rows.some((r) => r.number === f.number)), native: async () => [], open: async () => false, requeue: (k) => s.reset!(k), now: () => t, log: () => undefined });
    await dep.tick(() => undefined);
    expect(dep.unblocks('o/r#57')).toEqual(['o/r#32']);
    expect(await s.fill()).toEqual(['o/r#57']);
    expect(s.place!(rows[0]! as never)).toMatchObject({ place: 'waiting', gate: 'PR 57' });
    s.ended('o/r#57', 'done');
    rows = [row(32) as never];
    await dep.tick(() => undefined);
    expect(dep.gateOf('o/r#32')).toBeUndefined();
    expect(await s.fill()).toEqual(['o/r#32']);
  });
});
