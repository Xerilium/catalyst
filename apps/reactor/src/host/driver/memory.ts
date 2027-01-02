/**
 * What Reactor itself uses: its parts by process type, the numbers of the app host, its caches, and a 24-hour series of the total.
 * No heap snapshot and no profiler: only counts that cost nothing to read.
 */
import type { CacheStat, MemorySegment, ReactorMemory, ReactorPart } from './types';
import { STEP_MS } from '../limits';
export { STEP_MS };

/** One process of the app, as Electron's `app.getAppMetrics()` answers it; memory is in KB. */
export interface AppMetric { pid: number; type: string; serviceName?: string; memory: { workingSetSize: number } }

/** The plain words of each part. @req FR:reactor/sweep-driver/monitor.usage.reactor */
export const PART_LABEL: Record<ReactorPart['id'], string> = { host: 'Background work', board: 'Board window', pane: 'PR browser', gpu: 'Graphics', network: 'Network', other: 'Helpers' };
const ORDER: ReactorPart['id'][] = ['host', 'board', 'pane', 'gpu', 'network', 'other'];
const mb = (bytes: number) => Math.round((bytes / 1048576) * 10) / 10;

/**
 * The parts of Reactor by process type. A renderer is the board window or the PR browser by its pid; a part with no process is left out.
 * @req FR:reactor/sweep-driver/memory
 */
export function splitParts(metrics: AppMetric[], kindOf: (pid: number) => 'board' | 'pane' | undefined): ReactorPart[] {
  const sum = new Map<ReactorPart['id'], number>();
  for (const m of metrics) {
    const id: ReactorPart['id'] = m.type === 'Browser' ? 'host'
      : m.type === 'Tab' ? kindOf(m.pid) ?? 'other'
        : m.type === 'GPU' ? 'gpu'
          : m.type === 'Utility' && /network/i.test(m.serviceName ?? '') ? 'network'
            : 'other';
    sum.set(id, (sum.get(id) ?? 0) + (m.memory?.workingSetSize ?? 0) * 1024);
  }
  return ORDER.filter((id) => sum.has(id)).map((id) => ({ id, label: PART_LABEL[id], memMB: mb(sum.get(id)!) }));
}

/** The 24 hours of the series, once a minute. @req FR:reactor/sweep-driver/memory.series */
export const SERIES_MAX = 24 * 60;
/** The rise over an hour that the page names. @req FR:reactor/sweep-driver/monitor.usage.trend */
export const GROWTH = 0.2;

/**
 * Deletes the oldest entries of a map or a set until it holds at most `max`.
 * @req FR:reactor/sweep-driver/memory.caps
 */
export function trim<K>(m: Map<K, unknown> | Set<K>, max: number): void {
  while (m.size > max) { const first = m.keys().next(); if (first.done) return; m.delete(first.value); }
}

export interface MemoryDeps {
  now?: () => number;
  /** Electron's process list; without it, the app host stands for all of Reactor. */
  metrics?: () => AppMetric[];
  /** Whether a renderer pid is the board window or the PR browser. */
  kindOf?: (pid: number) => 'board' | 'pane' | undefined;
  /** The in-memory caches of the host; their rough sizes only when `sized`, as a size costs a walk. */
  caches?: (sized: boolean) => CacheStat[];
  usage?: () => NodeJS.MemoryUsage;
  /** The footprint of some pids in MB, read at each sample; it replaces the working set, which counts shared pages. @req FR:reactor/sweep-driver/memory.footprint */
  footprint?: (pids: number[]) => Promise<Map<number, number>>;
}

/**
 * @req FR:reactor/sweep-driver/memory
 * @req FR:reactor/sweep-driver/memory.series
 * @req FR:reactor/sweep-driver/monitor.usage.trend
 */
export function createMemory({ now = Date.now, metrics, kindOf = () => undefined, caches = () => [], usage = () => process.memoryUsage(), footprint }: MemoryDeps = {}) {
  let feet = new Map<number, number>();
  const points: { at: number; mb: number; entries: number }[] = [];
  const parts = (): ReactorPart[] => {
    let list: ReactorPart[] = [];
    try { list = metrics ? splitParts(metrics().map((m) => (feet.has(m.pid) ? { ...m, memory: { workingSetSize: feet.get(m.pid)! * 1024 } } : m)), kindOf) : []; } catch { list = []; }
    return list.length ? list : [{ id: 'host', label: PART_LABEL.host, memMB: mb(usage().rss) }];
  };
  const entries = (c: CacheStat[]) => c.reduce((a, x) => a + x.entries, 0);
  const total = (p: ReactorPart[]) => Math.round(p.reduce((a, x) => a + x.memMB, 0) * 10) / 10;
  /** The plain sentence when the total rose more than 20% in an hour while the caches gained no entries. */
  const growth = (): string | undefined => {
    const last = points.at(-1);
    if (!last) return undefined;
    const old = [...points].reverse().find((p) => last.at - p.at >= 60 * 60_000);
    if (!old || old.mb <= 0) return undefined;
    const rise = (last.mb - old.mb) / old.mb;
    return rise > GROWTH && last.entries <= old.entries ? `Reactor memory rose ${Math.round(rise * 100)}% in the last hour with no new data.` : undefined;
  };
  return {
    /** Adds one point when a minute passed since the last. */
    sample() {
      const t = now();
      const last = points.at(-1);
      if (footprint && metrics) { try { void footprint(metrics().map((m) => m.pid)).then((f) => { if (f.size) feet = f; }, () => undefined); } catch { /* the working set stays */ } }
      if (last && t - last.at < STEP_MS) return;
      let c: CacheStat[] = [];
      try { c = caches(false); } catch { c = []; }
      points.push({ at: t, mb: total(parts()), entries: entries(c) });
      if (points.length > SERIES_MAX) points.splice(0, points.length - SERIES_MAX);
    },
    view(): ReactorMemory {
      const p = parts();
      const u = usage();
      let c: CacheStat[] = [];
      try { c = caches(true); } catch { c = []; }
      const g = growth();
      const B = 1048576;
      const segments: MemorySegment[] = [
        ...p.map((x): MemorySegment => ({ id: x.id, group: 'process', label: x.label, bytes: Math.round(x.memMB * B) })),
        { id: 'heap', group: 'host', label: 'Heap', bytes: u.heapUsed },
        { id: 'external', group: 'host', label: 'External', bytes: u.external },
        { id: 'arrayBuffers', group: 'host', label: 'Array buffers', bytes: u.arrayBuffers },
        ...c.filter((x) => x.approxMB !== undefined).map((x): MemorySegment => ({ id: `cache:${x.name}`, group: 'cache', label: x.name, bytes: Math.round(x.approxMB! * B) })),
      ];
      return {
        totalMB: total(p),
        parts: p,
        segments,
        host: { rssMB: mb(u.rss), heapMB: mb(u.heapUsed), externalMB: mb(u.external), arrayBuffersMB: mb(u.arrayBuffers), caches: c },
        trend: points.map((x) => x.mb),
        ...(points.length ? { trendFrom: new Date(points[0]!.at).toISOString() } : {}),
        ...(g ? { growth: g } : {}),
      };
    },
  };
}
export type Memory = ReturnType<typeof createMemory>;

/** The rough size in MB of a value as JSON; undefined when it does not serialize. */
export function approxMB(v: unknown): number | undefined {
  try { const s = JSON.stringify(v); return s === undefined ? undefined : mb(s.length * 2); } catch { return undefined; }
}
