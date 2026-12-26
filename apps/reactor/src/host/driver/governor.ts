/**
 * The capacity governor: it reads the limits, smooths the load, and says whether a new run may start. It never stops a run.
 */
import type { Capacity, Cause, Consumer, HistoryPoint, HoldEvent, Meter, MeterKind, Usage as ProcUsage } from './types';

export interface Limits {
  maxSessions: number; maxServers: number; cpuHigh: number; cpuLow: number; memHigh: number; memLow: number;
  /** The percent of each limit from which a metric counts as near. @req FR:reactor/sweep-driver/governor.near */
  nearPercent: number;
}
export interface Usage { sessions: number; servers: number }
export interface LoadSample { cpu: number; mem: number }

/** @req FR:reactor/sweep-driver/governor.config */
export const DEFAULT_LIMITS: Limits = { maxSessions: 3, maxServers: 1, cpuHigh: 80, cpuLow: 60, memHigh: 85, memLow: 70, nearPercent: 80 };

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
    nearPercent: whole(values['queue.driver.nearPercent'], 50, 99) ?? DEFAULT_LIMITS.nearPercent,
  };
}

export interface Governor {
  /** Adds one load sample. */
  push(s: LoadSample): void;
  held(): boolean;
  /** Why it holds; with the process usage, the reason names the top consumers. @req FR:reactor/sweep-driver/governor.cause.held */
  reason(usage?: ProcUsage): string | undefined;
  /** Each metric near or over its limit, the most pressing first. @req FR:reactor/sweep-driver/governor.cause */
  causes(u: Usage, usage?: ProcUsage): Cause[];
  /** Says whether one more run may start now. */
  /** `ai: false` skips the session and server limits; only the CPU and memory hold applies. @req FR:reactor/sweep-driver/governor.sessions.ai */
  /** `requested: true` is a run the owner asked for: the CPU and memory hold never stops it, only the session limit and memory over `HARD_MEM`. @req FR:reactor/sweep-driver/run.now.load */
  admit(u: Usage, opts?: { ai?: boolean; server?: boolean; requested?: boolean }): { ok: true } | { ok: false; reason: string };
  capacity(u: Usage): Capacity;
  /** The smoothed load. */
  load(): LoadSample;
  history(): HistoryPoint[];
  events(): HoldEvent[];
  subscribe(fn: () => void): () => void;
}

/** The memory percent at which not even a run the owner asked for starts. */
export const HARD_MEM = 90;
/** The start of the reason on a row that waits for memory; the row then offers Start anyway. */
export const MEM_WAIT = 'Waiting for memory:';
const WINDOW = 3;
/** The points under the high mark at which a hold ends, when the low mark is lower. @req FR:reactor/sweep-driver/governor.hold.resume */
export const RELEASE_GAP = 5;
/** The mark under which a hold ends: the low mark, or 5 points under the high mark when that is higher. */
export const releaseMark = (high: number, low: number): number => Math.max(low, high - RELEASE_GAP);
const KEEP_HISTORY = 60;
const KEEP_EVENTS = 50;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const round = (n: number) => Math.round(n * 10) / 10;

/** `3.1 GB` or `340 MB`. */
const memWords = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`);
const nameOf = (c: Consumer) => (c.stem ? `${c.label} (${c.stem})` : c.label);
/** The top consumers in words, such as `Google Chrome 3.1 GB, Docker 1.9 GB`; empty when there are none. */
function topWords(kind: 'cpu' | 'mem', usage: ProcUsage | undefined): string {
  if (!usage?.ok) return '';
  const list = kind === 'mem' ? usage.mem : usage.cpu;
  return list.map((c) => `${nameOf(c)} ${kind === 'mem' ? memWords(c.memMB) : `${round(c.cpu ?? 0)}%`}`).join(', ');
}
const NAME: Record<MeterKind, string> = { sessions: 'Sessions', servers: 'Servers', cpu: 'CPU', mem: 'Memory' };

/**
 * The text of one cause: the metric, then its top consumers or the split by Reactor and other.
 * @req FR:reactor/sweep-driver/governor.cause
 * @req FR:reactor/sweep-driver/governor.cause.count
 * @req FR:reactor/sweep-driver/governor.top.fail
 * @req FR:reactor/sweep-driver/governor.top.windows
 */
function causeText(m: Meter, usage: ProcUsage | undefined): string {
  if (m.kind === 'sessions' || m.kind === 'servers') {
    const head = `${NAME[m.kind]} ${m.used} of ${m.limit}`;
    const s = usage?.ok ? usage[m.kind] : undefined;
    return s ? `${head}: ${s.reactor} by Reactor, ${s.other} other.` : `${head}.`;
  }
  const head = `${NAME[m.kind]} ${Math.round(m.used)}%`;
  if (!usage) return `${head}.`;
  if (!usage.ok) return `${head}. Cannot read the process list.`;
  if (m.kind === 'cpu' && usage.memOnly) return `${head}. Windows shows memory only per process.`;
  const top = topWords(m.kind, usage);
  return top ? `${head}: ${top}.` : `${head}.`;
}

/**
 * @req FR:reactor/sweep-driver/governor.sessions
 * @req FR:reactor/sweep-driver/governor.servers
 * @req FR:reactor/sweep-driver/governor.hold
 * @req FR:reactor/sweep-driver/governor.hold.resume
 * @req FR:reactor/sweep-driver/governor.hold.smooth
 * @req FR:reactor/sweep-driver/governor.hold.live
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
  let holdKind: 'cpu' | 'mem' | undefined;
  let last: Usage = { sessions: 0, servers: 0 };

  const load = (): LoadSample => ({ cpu: round(mean(recent.map((s) => s.cpu))), mem: round(mean(recent.map((s) => s.mem))) });
  const meters = (u: Usage, lim: Limits): Meter[] => {
    const l = load();
    return [
      { kind: 'sessions', used: u.sessions, limit: lim.maxSessions }, { kind: 'servers', used: u.servers, limit: lim.maxServers },
      { kind: 'cpu', used: l.cpu, limit: lim.cpuHigh }, { kind: 'mem', used: l.mem, limit: lim.memHigh },
    ];
  };
  const note = (event: HoldEvent['event'], reason: string) => { log.push({ at: now().toISOString(), event, reason }); if (log.length > KEEP_EVENTS) log.shift(); };

  return {
    push(s) {
      recent.push(s);
      if (recent.length > WINDOW) recent.shift();
      const l = load();
      const lim = limits();
      if (!hold) {
        if (l.cpu > lim.cpuHigh) { hold = `CPU ${Math.round(l.cpu)}% is over ${lim.cpuHigh}%.`; holdKind = 'cpu'; note('hold', hold); }
        else if (l.mem > lim.memHigh) { hold = `Memory ${Math.round(l.mem)}% is over ${lim.memHigh}%.`; holdKind = 'mem'; note('hold', hold); }
      } else {
        // The marks come from the limits of now, so a raised limit ends a hold at once. @req FR:reactor/sweep-driver/governor.hold.live
        const cpuOk = releaseMark(lim.cpuHigh, lim.cpuLow);
        const memOk = releaseMark(lim.memHigh, lim.memLow);
        if (l.cpu < cpuOk && l.mem < memOk) {
          note('resume', `CPU ${Math.round(l.cpu)}% and memory ${Math.round(l.mem)}% are below ${cpuOk}% and ${memOk}%.`);
          hold = undefined;
          holdKind = undefined;
        }
      }
      history.push({ at: now().toISOString(), cpu: l.cpu, mem: l.mem, ...last });
      if (history.length > KEEP_HISTORY) history.shift();
      for (const fn of subs) fn();
    },
    held: () => !!hold,
    reason(usage) {
      const top = hold && holdKind ? topWords(holdKind, usage) : '';
      return top ? `${hold!.replace(/\.$/, '')}: ${top}.` : hold;
    },
    /**
     * A metric is near from the near mark of its current limit, and over past the limit; a session or server count at its limit is over.
     * @req FR:reactor/sweep-driver/governor.near
     */
    causes(u, usage) {
      const lim = limits();
      const out: (Cause & { r: number })[] = [];
      for (const m of meters(u, lim)) {
        if (m.used <= 0) continue;
        const count = m.kind === 'sessions' || m.kind === 'servers';
        const over = count ? m.used >= m.limit : m.used > m.limit;
        const near = m.used >= (m.limit * lim.nearPercent) / 100;
        if (!over && !near) continue;
        out.push({ kind: m.kind, used: m.used, limit: m.limit, level: over ? 'over' : 'near', text: causeText(m, usage), ...(usage ? { usage } : {}), r: m.limit > 0 ? m.used / m.limit : Infinity });
      }
      return out.sort((a, b) => b.r - a.r).map(({ r: _r, ...c }) => c);
    },
    admit(u, opts) {
      const lim = limits();
      if (opts?.requested) {
        const m = load().mem;
        if (m >= HARD_MEM) return { ok: false, reason: `${MEM_WAIT} ${Math.round(m)}% used` };
      } else if (hold) return { ok: false, reason: hold };
      if (opts?.ai === false) return { ok: true };
      if (u.sessions >= lim.maxSessions) return { ok: false, reason: `Sessions at the limit of ${lim.maxSessions}.` };
      // Only work that starts a live-test server waits for a server. @req FR:reactor/sweep-driver/governor.servers
      if (opts?.server && u.servers >= lim.maxServers) return { ok: false, reason: `Servers at the limit of ${lim.maxServers}.` };
      return { ok: true };
    },
    capacity(u) {
      last = u;
      const lim = limits();
      const list = meters(u, lim);
      // A zero limit counts as full, so the binding metric is never a divide by zero.
      const ratio = (m: Meter) => (m.limit > 0 ? m.used / m.limit : 1);
      let binding: MeterKind = 'sessions';
      let best = -1;
      for (const m of list) if (ratio(m) > best) { best = ratio(m); binding = m.kind; }
      return { meters: list, binding, near: lim.nearPercent };
    },
    load,
    history: () => [...history],
    events: () => [...log],
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
  };
}
