/**
 * The pace of the queue: how long runs take now, how long the queue takes to clear, and how many actions with no AI may run at once.
 * @req FR:reactor/sweep-driver/quick.cap
 * @req FR:reactor/sweep-driver/pace.drain
 */
import type { Run } from './types';

/** The most runs of one kind that the rolling measure reads. */
const WINDOW = 60;
/** The least runs of one kind that make a measure; fewer use the default. */
const MIN_SAMPLES = 5;
/** What a run of each kind takes when there is no measure yet, in minutes. */
const DEFAULT_MIN = { check: 3, ai: 10 } as const;

export interface Pace { p50Min: number; p90Min: number; samples: number }

const pick = (sorted: number[], q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;

/** The median and the 90th percentile of the recent runs that ended well, in minutes. A hung run is no outlier of the median. */
export function paceOf(runs: Run[], kind: 'check' | 'ai'): Pace {
  const mins = runs
    .filter((r) => r.status === 'done' && r.endedAt && (kind === 'check' ? r.kind === 'update-status' : r.kind !== 'update-status' && r.kind !== 'server'))
    .slice(-WINDOW)
    .map((r) => (Date.parse(r.endedAt!) - Date.parse(r.startedAt)) / 60_000)
    .filter((m) => Number.isFinite(m) && m >= 0)
    .sort((a, b) => a - b);
  if (mins.length < MIN_SAMPLES) return { p50Min: DEFAULT_MIN[kind], p90Min: DEFAULT_MIN[kind] * 2, samples: mins.length };
  return { p50Min: Math.max(0.1, pick(mins, 0.5)), p90Min: Math.max(0.1, pick(mins, 0.9)), samples: mins.length };
}

/** Minutes to clear the queue: each lane takes its queued count times its median, shared over its places; the lanes run side by side. */
export function drainMin(o: { checks: number; ai: number; checkSlots: number; aiSlots: number; checkPace: Pace; aiPace: Pace }): number {
  const lane = (n: number, slots: number, p: Pace) => (n <= 0 ? 0 : (n * p.p50Min) / Math.max(1, slots));
  return Math.ceil(Math.max(lane(o.checks, o.checkSlots, o.checkPace), lane(o.ai, o.aiSlots, o.aiPace)));
}

export const QUICK_DEFAULT = 3;
export const QUICK_MAX = 12;

export type QuickCode = 'backlog' | 'quota-low' | 'cpu-high' | 'mem-high' | 'base' | 'fixed';
export interface QuickPlan {
  /** The places in use now. */
  effective: number;
  /** The places with no backlog: 3 (reason unknown, kept), or the set number when it is under 3. */
  base: number;
  /** The most places: 12, or the set number. */
  ceiling: number;
  /** True while the places follow the queue; false when the owner fixed the number. */
  auto: boolean;
  reason: { code: QuickCode; drainMin: number; periodMin: number; cpuPct: number; memPct: number; quotaRemaining?: number };
}

/**
 * How many actions with no AI run at once.
 * With `queue.agent.quickSlotsAuto` on (the default), the base is 3 and the places grow to the ceiling (`queue.agent.quickSlots`, 1 to 12, 12 when unset) only while the queue takes longer to clear than the sweep period and CPU, memory, and the GitHub quota have room.
 * CPU or memory near its limit, or a low quota, returns the base; at the limit, one place.
 * With it off, the set number is the places, and only a CPU or memory limit reached lowers them to one.
 * @req FR:reactor/sweep-driver/quick.cap
 * @req FR:reactor/sweep-driver/quick.cap.view
 */
export function quickPlan(o: { setting?: string; auto?: boolean; cpu: number; mem: number; nearRatio: number; drainMin: number; periodMin: number; rateLow?: boolean; quotaRemaining?: number }): QuickPlan {
  const n = Number(o.setting);
  const set = Number.isInteger(n) && n >= 1 && n <= QUICK_MAX ? n : undefined;
  const auto = o.auto !== false;
  const ceiling = auto ? (set ?? QUICK_MAX) : (set ?? QUICK_DEFAULT);
  const base = auto ? Math.min(QUICK_DEFAULT, ceiling) : ceiling;
  const pressure = Math.max(o.cpu, o.mem);
  const cpuPct = Math.round(o.cpu * 100);
  const memPct = Math.round(o.mem * 100);
  const why = (code: QuickCode, effective: number): QuickPlan => ({ effective, base, ceiling, auto, reason: { code, drainMin: o.drainMin, periodMin: Math.round(o.periodMin), cpuPct, memPct, ...(o.quotaRemaining !== undefined ? { quotaRemaining: o.quotaRemaining } : {}) } });
  const high = o.cpu >= o.mem ? 'cpu-high' as const : 'mem-high' as const;
  if (pressure >= 1) return why(high, 1);
  if (!auto) return why('fixed', ceiling);
  if (pressure >= o.nearRatio) return why(high, base);
  if (o.rateLow) return why('quota-low', base);
  return o.drainMin > o.periodMin ? why('backlog', ceiling) : why('base', base);
}

/** The places only, for the gate. */
export const quickCap = (o: Parameters<typeof quickPlan>[0]): number => quickPlan(o).effective;

/** The median time of each phase of recent runs, in seconds, for status updates and for AI runs. @req FR:reactor/sweep-driver/run.phases */
export function phaseSummary(runs: Run[]): Record<'check' | 'ai', Record<string, number>> {
  const out: Record<'check' | 'ai', Record<string, number>> = { check: {}, ai: {} };
  for (const kind of ['check', 'ai'] as const) {
    const by: Record<string, number[]> = {};
    for (const r of runs.filter((x) => x.phases && (kind === 'check' ? x.kind === 'update-status' : x.kind !== 'update-status' && x.kind !== 'server')).slice(-WINDOW)) for (const [k, ms] of Object.entries(r.phases!)) (by[k] ??= []).push(ms);
    for (const [k, v] of Object.entries(by)) { v.sort((a, b) => a - b); out[kind][k] = Math.round(pick(v, 0.5) / 1000); }
  }
  return out;
}
