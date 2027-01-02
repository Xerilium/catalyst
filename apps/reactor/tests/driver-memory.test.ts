import { describe, expect, it } from 'vitest';
import { createMemory, SERIES_MAX, splitParts, STEP_MS, trim, type AppMetric } from '../src/host/driver/memory';
import { createDeps } from '../src/host/driver/deps';
import { GitHub, MAX_ETAG_BYTES, etagStats, type EtagCache, type Fetch } from '@xerilium/catalyst-queue/github';

const MB = 1024; // workingSetSize is in KB
const metric = (pid: number, type: string, mb: number, serviceName?: string): AppMetric => ({ pid, type, memory: { workingSetSize: mb * MB }, ...(serviceName ? { serviceName } : {}) });
const usage = (rss: number, heap = 50): NodeJS.MemoryUsage => ({ rss: rss * 1048576, heapUsed: heap * 1048576, heapTotal: 0, external: 3 * 1048576, arrayBuffers: 1048576 });

describe('memory of Reactor', () => {
  // @req FR:reactor/sweep-driver/memory
  // @req FR:reactor/sweep-driver/monitor.usage.reactor
  it('splits Reactor into its parts in plain words by process type, and the board window from the PR browser by pid', () => {
    const parts = splitParts([
      metric(1, 'Browser', 424), metric(2, 'Tab', 411), metric(3, 'Tab', 315), metric(4, 'GPU', 125),
      metric(5, 'Utility', 95, 'network.mojom.NetworkService'), metric(6, 'Utility', 20, 'storage.mojom.StorageService'),
    ], (pid) => (pid === 2 ? 'board' : pid === 3 ? 'pane' : undefined));
    expect(parts).toEqual([
      { id: 'host', label: 'Background work', memMB: 424 },
      { id: 'board', label: 'Board window', memMB: 411 },
      { id: 'pane', label: 'PR browser', memMB: 315 },
      { id: 'gpu', label: 'Graphics', memMB: 125 },
      { id: 'network', label: 'Network', memMB: 95 },
      { id: 'other', label: 'Helpers', memMB: 20 },
    ]);
  });
  // @req FR:reactor/sweep-driver/memory
  it('answers the numbers of the app host and each cache, with sizes only on request, and the host alone with no Electron list', () => {
    const asked: boolean[] = [];
    const m = createMemory({ usage: () => usage(300), caches: (sized) => { asked.push(sized); return [{ name: 'Board', entries: 40, ...(sized ? { approxMB: 2 } : {}) }]; } });
    m.sample();
    const v = m.view();
    expect(v.parts).toEqual([{ id: 'host', label: 'Background work', memMB: 300 }]);
    expect(v.totalMB).toBe(300);
    expect(v.host).toEqual({ rssMB: 300, heapMB: 50, externalMB: 3, arrayBuffersMB: 1, caches: [{ name: 'Board', entries: 40, approxMB: 2 }] });
    expect(asked).toEqual([false, true]);
  });
  // @req FR:reactor/sweep-driver/memory.series
  it('keeps one point a minute for 24 hours at most', () => {
    let t = 0;
    const m = createMemory({ now: () => t, usage: () => usage(100) });
    m.sample();
    t += STEP_MS - 1;
    m.sample();
    expect(m.view().trend).toHaveLength(1);
    for (let i = 0; i < SERIES_MAX + 10; i++) { t += STEP_MS; m.sample(); }
    expect(m.view().trend).toHaveLength(SERIES_MAX);
    expect(m.view().trendFrom).toBe(new Date(t - (SERIES_MAX - 1) * STEP_MS).toISOString());
  });
  // @req FR:reactor/sweep-driver/monitor.usage.trend
  it('says when memory rose more than 20% in an hour with no new cache entries, and nothing when the data grew too', () => {
    let t = 0;
    let rss = 100;
    let entries = 10;
    const m = createMemory({ now: () => t, usage: () => usage(rss), caches: () => [{ name: 'Board', entries }] });
    for (let i = 0; i <= 60; i++) { m.sample(); t += STEP_MS; rss += 0.5; }
    expect(m.view().growth).toBe('Reactor memory rose 30% in the last hour with no new data.');
    entries = 20;
    t += STEP_MS;
    m.sample();
    expect(m.view().growth).toBeUndefined();
    const flat = createMemory({ now: () => t, usage: () => usage(100) });
    for (let i = 0; i <= 60; i++) { flat.sample(); t += STEP_MS; }
    expect(flat.view().growth).toBeUndefined();
  });
});

describe('caps on what grows with use', () => {
  // @req FR:reactor/sweep-driver/memory.caps
  it('trims a map or a set to its newest entries', () => {
    const m = new Map([[1, 'a'], [2, 'b'], [3, 'c']]);
    trim(m, 2);
    expect([...m.keys()]).toEqual([2, 3]);
    const s = new Set([1, 2, 3]);
    trim(s, 1);
    expect([...s]).toEqual([3]);
  });
  // @req FR:reactor/sweep-driver/memory.caps
  it('keeps the install of the last 100 folders only', async () => {
    const calls: string[] = [];
    const deps = createDeps({ exists: (p) => p.includes('.bin'), version: () => '1.0.0', stamp: () => 's' });
    // Only the install counts; the version check answers the installed version.
    const sh = async (_c: string, a: string[], o: { cwd: string }) => { if (a.includes('--version')) return { code: 0, out: '1.0.0' }; calls.push(o.cwd); return { code: 0, out: '' }; };
    for (let i = 0; i < 150; i++) await deps.ensure(`/w/${i}`, 'o/r', sh, {});
    await deps.ensure('/w/149', 'o/r', sh, {});
    await deps.ensure('/w/0', 'o/r', sh, {});
    expect(calls.filter((c) => c === '/w/149')).toHaveLength(1);
    expect(calls.filter((c) => c === '/w/0')).toHaveLength(2);
  });
  // @req FR:reactor/sweep-driver/memory.caps
  // @req FR:reactor/github-connection/read.cond.store
  it('keeps the GitHub answers under 64 MB, the oldest going first, and answers their entries and size', async () => {
    const big = 'x'.repeat(9 * 1024 * 1024);
    let n = 0;
    const f: Fetch = async () => ({ ok: true, status: 200, headers: { get: (k: string) => (k === 'etag' ? `"e${n++}"` : null) }, json: async () => ({ big }) });
    const etags: EtagCache = new Map();
    const gh = new GitHub('t', f, 0, etags);
    for (let i = 0; i < 6; i++) await (gh as unknown as { call(u: string): Promise<unknown> }).call(`https://api.github.com/repos/o/r/pulls/${i}`).catch(() => undefined);
    const s = etagStats(etags);
    expect(s.entries).toBeGreaterThan(0);
    expect(s.approxMB * 1048576).toBeLessThanOrEqual(MAX_ETAG_BYTES);
    expect([...etags.keys()].some((k) => k.endsWith('/pulls/0'))).toBe(false);
    expect([...etags.keys()].some((k) => k.endsWith('/pulls/5'))).toBe(true);
  });
});

describe('segments of the memory gauge', () => {
  // @req FR:reactor/sweep-driver/monitor.usage.segments
  it('lists each process, the heap, and each sized cache with a size in bytes', () => {
    const m = createMemory({
      metrics: () => [metric(1, 'Browser', 100), metric(2, 'Tab', 50)], kindOf: (pid) => (pid === 2 ? 'board' : undefined),
      usage: () => usage(300, 40), caches: (sized) => [{ name: 'GitHub answers', entries: 3, ...(sized ? { approxMB: 4 } : {}) }, { name: 'Notices', entries: 1 }],
    });
    const seg = m.view().segments;
    expect(seg.find((s) => s.id === 'host')).toEqual({ id: 'host', group: 'process', label: 'Background work', bytes: 100 * 1048576 });
    expect(seg.find((s) => s.id === 'board')).toMatchObject({ group: 'process', bytes: 50 * 1048576 });
    expect(seg.find((s) => s.id === 'heap')).toEqual({ id: 'heap', group: 'host', label: 'Heap', bytes: 40 * 1048576 });
    expect(seg.find((s) => s.id === 'cache:GitHub answers')).toEqual({ id: 'cache:GitHub answers', group: 'cache', label: 'GitHub answers', bytes: 4 * 1048576 });
    expect(seg.some((s) => s.id === 'cache:Notices')).toBe(false);
  });
});

describe('footprint of Reactor', () => {
  // @req FR:reactor/sweep-driver/memory.footprint
  it('reads the footprint of each pid from the tool output, in MB', async () => {
    const { parseFootprint, readFootprint } = await import('../src/host/driver/footprint');
    const out = 'Reactor [70050]: 64-bit    Footprint: 152 MB (16384 bytes per page)\nElectron Helper (GPU) [70052]: 64-bit    Footprint: 2048 KB (16384 bytes per page)\nSummary Footprint: 154 MB\n';
    expect([...parseFootprint(out)]).toEqual([[70050, 152], [70052, 2]]);
    expect(await readFootprint([1], async () => { throw new Error('no tool'); })).toEqual(new Map());
    expect(await readFootprint([], async () => ({ code: 0, out }))).toEqual(new Map());
  });
  // @req FR:reactor/sweep-driver/memory.footprint
  it('shows the footprint in place of the working set once a sample read it', async () => {
    const m = createMemory({ metrics: () => [metric(1, 'Browser', 780)], usage: () => usage(300), footprint: async (pids) => new Map(pids.map((p) => [p, 150])) });
    expect(m.view().parts[0]!.memMB).toBe(780);
    m.sample();
    await new Promise((r) => setTimeout(r, 0));
    expect(m.view().parts[0]!.memMB).toBe(150);
  });
});
