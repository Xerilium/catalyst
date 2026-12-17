/**
 * The capacity governor: it reads the limits, smooths the load, and says whether a new run may start. It never stops a run.
 */
import type { Capacity, HistoryPoint, HoldEvent, Meter, MeterKind } from './types';

export interface Limits { maxSessions: number; maxServers: number; cpuHigh: number; cpuLow: number; memHigh: number; memLow: number }
export interface Usage { sessions: number; servers: number }
export interface LoadSample { cpu: number; mem: number }

/** @req FR:reactor/sweep-driver/governor.config */
export const DEFAULT_LIMITS: Limits = { maxSessions: 3, maxServers: 2, cpuHigh: 80, cpuLow: 60, memHigh: 85, memLow: 70 };

const whole = (v: string | undefined, min: number, max: number): number | undefined => {
  const n = Number(v?.trim());
  return v?.trim() && Number.isInteger(n) && n >= min && n <= max ? n : undefined;
};
/** `high/low` percent text, or the fallback when the text is not two whole numbers with low below high. */
const pair = (v: string | undefined, def: [number, number]): [number, number] => {
  const m = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(v ?? '');
  if (!m) return def;
  const [high, low] = [Number(m[1]), Number(m[2])];
  return high >= 10 && high <= 100 && low >= 10 && low <= high ? [high, low] : def;
};

/**
 * @req FR:reactor/sweep-driver/governor.config
 */
export function parseLimits(values: Record<string, string>): Limits {
  const [cpuHigh, cpuLow] = pair(values['queue.agent.cpu'], [DEFAULT_LIMITS.cpuHigh, DEFAULT_LIMITS.cpuLow]);
  const [memHigh, memLow] = pair(values['queue.agent.mem'], [DEFAULT_LIMITS.memHigh, DEFAULT_LIMITS.memLow]);
  return {
    maxSessions: whole(values['queue.agent.maxSessions'], 1, 16) ?? whole(values['queue.agent.maxWorkers'], 1, 16) ?? DEFAULT_LIMITS.maxSessions,
    maxServers: whole(values['queue.agent.maxServers'], 0, 16) ?? DEFAULT_LIMITS.maxServers,
    cpuHigh, cpuLow, memHigh, memLow,
  };
}

export interface Governor {
  /** Adds one load sample. */
  push(s: LoadSample): void;
  held(): boolean;
  reason(): string | undefined;
  /** Says whether one more run may start now. */
  admit(u: Usage): { ok: true } | { ok: false; reason: string };
  capacity(u: Usage): Capacity;
  /** The smoothed load. */
  load(): LoadSample;
  history(): HistoryPoint[];
  events(): HoldEvent[];
  subscribe(fn: () => void): () => void;
}

const WINDOW = 3;
const KEEP_HISTORY = 60;
const KEEP_EVENTS = 50;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const round = (n: number) => Math.round(n * 10) / 10;

/**
 * @req FR:reactor/sweep-driver/governor.sessions
 * @req FR:reactor/sweep-driver/governor.servers
 * @req FR:reactor/sweep-driver/governor.hold
 * @req FR:reactor/sweep-driver/governor.hold.resume
 * @req FR:reactor/sweep-driver/governor.hold.smooth
 * @req FR:reactor/sweep-driver/governor.nokill
 * @req FR:reactor/sweep-driver/governor.output
 * @req FR:reactor/sweep-driver/governor.external
 * @req FR:reactor/sweep-driver/governor.external.limit
 */
export function createGovernor({ limits, now = () => new Date() }: { limits: () => Limits; now?: () => Date }): Governor {
  const recent: LoadSample[] = [];
  const history: HistoryPoint[] = [];
  const log: HoldEvent[] = [];
  const subs = new Set<() => void>();
  let hold: string | undefined;
  let last: Usage = { sessions: 0, servers: 0 };

  const load = (): LoadSample => ({ cpu: round(mean(recent.map((s) => s.cpu))), mem: round(mean(recent.map((s) => s.mem))) });
  const note = (event: HoldEvent['event'], reason: string) => { log.push({ at: now().toISOString(), event, reason }); if (log.length > KEEP_EVENTS) log.shift(); };

  return {
    push(s) {
      recent.push(s);
      if (recent.length > WINDOW) recent.shift();
      const l = load();
      const lim = limits();
      if (!hold) {
        if (l.cpu > lim.cpuHigh) { hold = `CPU ${Math.round(l.cpu)}% is over ${lim.cpuHigh}%.`; note('hold', hold); }
        else if (l.mem > lim.memHigh) { hold = `Memory ${Math.round(l.mem)}% is over ${lim.memHigh}%.`; note('hold', hold); }
      } else if (l.cpu < lim.cpuLow && l.mem < lim.memLow) {
        note('resume', `CPU ${Math.round(l.cpu)}% and memory ${Math.round(l.mem)}% are below ${lim.cpuLow}% and ${lim.memLow}%.`);
        hold = undefined;
      }
      history.push({ at: now().toISOString(), cpu: l.cpu, mem: l.mem, ...last });
      if (history.length > KEEP_HISTORY) history.shift();
      for (const fn of subs) fn();
    },
    held: () => !!hold,
    reason: () => hold,
    admit(u) {
      const lim = limits();
      if (hold) return { ok: false, reason: hold };
      if (u.sessions >= lim.maxSessions) return { ok: false, reason: `Sessions at the limit of ${lim.maxSessions}.` };
      if (u.servers >= lim.maxServers) return { ok: false, reason: `Servers at the limit of ${lim.maxServers}.` };
      return { ok: true };
    },
    capacity(u) {
      last = u;
      const lim = limits();
      const l = load();
      const meters: Meter[] = [
        { kind: 'sessions', used: u.sessions, limit: lim.maxSessions }, { kind: 'servers', used: u.servers, limit: lim.maxServers },
        { kind: 'cpu', used: l.cpu, limit: lim.cpuHigh }, { kind: 'mem', used: l.mem, limit: lim.memHigh },
      ];
      // A zero limit counts as full, so the binding metric is never a divide by zero.
      const ratio = (m: Meter) => (m.limit > 0 ? m.used / m.limit : 1);
      let binding: MeterKind = 'sessions';
      let best = -1;
      for (const m of meters) if (ratio(m) > best) { best = ratio(m); binding = m.kind; }
      return { meters, binding };
    },
    load,
    history: () => [...history],
    events: () => [...log],
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
  };
}
