/**
 * The time of each phase of a run over the last day: median and 90th percentile.
 * @req FR:reactor/sweep-driver/monitor.phases
 */
export interface PhaseStat { phase: 'checkout' | 'prepare' | 'install' | 'agent' | 'status'; runs: number; p50Sec: number; p90Sec: number }

const NAME: Record<string, PhaseStat['phase']> = { prepare: 'checkout', prep: 'prepare', install: 'install' };
const pct = (v: number[], p: number) => v[Math.min(v.length - 1, Math.floor(v.length * p))]!;

export function phaseStats(runs: { kind: string; startedAt?: string; endedAt?: string; phases?: Record<string, number> }[], now: number): PhaseStat[] {
  const by = new Map<PhaseStat['phase'], number[]>();
  for (const r of runs) {
    const at = Date.parse(r.endedAt ?? r.startedAt ?? '');
    if (!r.phases || !(now - at < 24 * 3_600_000)) continue;
    for (const [k, ms] of Object.entries(r.phases)) {
      if (typeof ms !== 'number') continue;
      const phase = k === 'run' ? (r.kind === 'update-status' ? 'status' : 'agent') : NAME[k];
      if (phase) (by.get(phase) ?? by.set(phase, []).get(phase)!).push(ms);
    }
  }
  const order: PhaseStat['phase'][] = ['checkout', 'prepare', 'install', 'agent', 'status'];
  return order.filter((p) => by.has(p)).map((phase) => { const v = by.get(phase)!.sort((a, b) => a - b); return { phase, runs: v.length, p50Sec: Math.round(pct(v, 0.5) / 1000), p90Sec: Math.round(pct(v, 0.9) / 1000) }; });
}
