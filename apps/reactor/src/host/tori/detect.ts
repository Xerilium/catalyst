/**
 * The detector of Tori: cheap, deterministic code that finds stuck work in a snapshot of the driver.
 * @req FR:reactor/tori/detect.kinds
 * @req FR:reactor/tori/detect.finding
 * @req FR:reactor/tori/detect.close
 */
export type FindingKind = 'auto-off' | 'run-long' | 'queue-stalled' | 'parked' | 'hold-long' | 'resting' | 'help';
export interface Finding { fingerprint: string; kind: FindingKind; severity: 'info' | 'warning' | 'error'; key?: string; evidence: string[]; /** When the finding was first seen, in ms. */ since: number }

export interface DetectInput {
  now: number;
  /** The queue items: the key, the state, the subgroup, and why a waiting one does not run. */
  items: { key: string; state: string; sub?: string; why?: string }[];
  /** The runs that are active. */
  runs: { id: string; key: string; startedAt: string; status: string }[];
  running: number;
  worklist: number;
  freeSlots: number;
  /** True while Auto-sweep is on. @req FR:reactor/tori/run.autooff */
  autoOn?: boolean;
  /** The cause that holds the whole driver. */
  hold?: string;
}

export interface Thresholds { runMs: number; stallMs: number; holdMs: number; restMs: number }
const MIN = 60_000;
export const DEFAULTS: Thresholds = { runMs: 45 * MIN, stallMs: 3 * MIN, holdMs: 10 * MIN, restMs: 5 * MIN };

interface Candidate { fingerprint: string; kind: FindingKind; severity: Finding['severity']; key?: string; evidence: string[]; wait: number }

export function createDetector(th: Partial<Thresholds> = {}) {
  const t = { ...DEFAULTS, ...th };
  const first = new Map<string, number>();
  return {
    check(i: DetectInput): Finding[] {
      const found: Candidate[] = [];
      if (i.autoOn === false && i.worklist > 0) found.push({ fingerprint: 'auto-off', kind: 'auto-off', severity: 'info', evidence: [`Auto-sweep is off with ${i.worklist} actionable PRs.`], wait: 0 });
      for (const r of i.runs) {
        const age = i.now - Date.parse(r.startedAt);
        if (r.status === 'running' && age > t.runMs) found.push({ fingerprint: `run-long:${r.key}`, kind: 'run-long', severity: 'warning', key: r.key, evidence: [`The run has gone ${Math.round(age / MIN)} min.`], wait: 0 });
      }
      if (i.autoOn !== false && i.worklist > 0 && i.running === 0 && i.freeSlots > 0 && !i.hold) found.push({ fingerprint: 'queue-stalled', kind: 'queue-stalled', severity: 'error', evidence: [`${i.worklist} waiting, ${i.freeSlots} sessions free, nothing running.`], wait: t.stallMs });
      for (const x of i.items) {
        if (x.state !== 'waiting' || !x.why) continue;
        if (x.why.startsWith('parked')) found.push({ fingerprint: `parked:${x.key}`, kind: 'parked', severity: 'warning', key: x.key, evidence: [x.why], wait: 0 });
        else if (/^waits for the next look/.test(x.why)) found.push({ fingerprint: `resting:${x.key}`, kind: 'resting', severity: 'info', key: x.key, evidence: [x.why], wait: t.restMs });
      }
      if (i.hold) found.push({ fingerprint: 'hold-long', kind: 'hold-long', severity: 'error', evidence: [i.hold], wait: t.holdMs });
      const open = new Set(found.map((f) => f.fingerprint));
      for (const k of [...first.keys()]) if (!open.has(k)) first.delete(k);
      const out: Finding[] = [];
      for (const f of found) {
        if (!first.has(f.fingerprint)) first.set(f.fingerprint, i.now);
        const since = first.get(f.fingerprint)!;
        if (i.now - since >= f.wait) out.push({ fingerprint: f.fingerprint, kind: f.kind, severity: f.severity, ...(f.key ? { key: f.key } : {}), evidence: f.evidence, since });
      }
      return out;
    },
  };
}
