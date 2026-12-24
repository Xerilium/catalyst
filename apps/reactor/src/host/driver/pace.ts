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

export const QUICK_DEFAULT = 6;
export const QUICK_MAX = 12;

/**
 * How many actions with no AI run at once.
 * The setting `queue.agent.quickSlots` (1 to 12) is the ceiling; with no setting the base is 6, and it grows to 12 while the queue takes longer to clear than the sweep period.
 * CPU or memory near its limit halves the places, and at the limit leaves one. The GitHub quota holds all of them separately.
 * @req FR:reactor/sweep-driver/quick.cap
 */
export function quickCap(o: { setting?: string; pressure: number; nearRatio: number; drainMin: number; periodMin: number }): number {
  const n = Number(o.setting);
  const fixed = Number.isInteger(n) && n >= 1 && n <= QUICK_MAX ? n : undefined;
  const base = fixed ?? (o.drainMin > o.periodMin ? QUICK_MAX : QUICK_DEFAULT);
  if (o.pressure >= 1) return 1;
  if (o.pressure >= o.nearRatio) return Math.max(1, Math.ceil(base / 2));
  return base;
}
