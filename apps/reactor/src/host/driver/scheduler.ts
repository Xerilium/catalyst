/**
 * Auto-sweep: the background actions. On an interval it adds the AI action of each PR that needs one to its worklist; the driver starts each item with no request.
 */
import type { DispatchRequest, GroupId, QueueList } from '@xerilium/catalyst-queue/schema';
import type { Work } from './executor';
import type { Parked } from './types';
import { AUTO_MIN_DEFAULT } from '@xerilium/catalyst-queue/settings';
import { isOn } from './driver';

/**
 * The action of each group that needs one; no other group gets an action.
 * @req FR:reactor/sweep-driver/auto.map
 */
export const AUTO_ACTION: Partial<Record<GroupId, 'review' | 'sweep'>> = { unreviewed: 'review', 'autopilot-approved': 'sweep', 'autopilot-attention': 'sweep', autopilot: 'sweep', 'autopilot-draft': 'sweep', sweep: 'sweep' };
/** The groups that get a sweep only when the PR changed after its last run. @req FR:reactor/sweep-driver/auto.changed */
const ON_CHANGE: ReadonlySet<GroupId> = new Set<GroupId>(['autopilot-approved', 'autopilot-attention', 'autopilot', 'autopilot-draft']);

/** The least time between two actions the scheduler queues for one PR. @req FR:reactor/sweep-driver/auto.cooldown */
export const COOLDOWN_MS = 60 * 60_000;

/** The interval of the looks: `queue.agent.autoMin`, 1 to 120 minutes, default 20. @req FR:reactor/sweep-driver/auto.tick */
export function autoMs(values: Record<string, string>): number {
  const v = values['queue.agent.autoMin']?.trim();
  const n = Number(v);
  return (v && Number.isInteger(n) && n >= 1 && n <= 120 ? n : AUTO_MIN_DEFAULT) * 60_000;
}

export interface SchedulerDeps {
  values: () => Record<string, string>;
  /** True while the owner or the breaker paused Auto-sweep. */
  paused: () => boolean;
  /** The last board read, with no new read. */
  board: () => QueueList | undefined;
  /** True while the PR has an open request or a live run. */
  busy: (key: string) => boolean;
  /** The class and the command of the action, as a click finds them. @req FR:reactor/sweep-driver/auto.map */
  plan: (key: string, kind: AutoKind) => Promise<{ repoClass: DispatchRequest['repoClass']; command?: string }>;
  /** The start of the last run of the PR, ISO 8601, or undefined. @req FR:reactor/sweep-driver/auto.changed */
  lastRun?: (key: string) => string | undefined;
  now: () => number;
  log: (event: string, fields: Record<string, unknown>) => void;
}

export type AutoKind = 'review' | 'sweep';

export interface Scheduler {
  /** True when the interval passed since the last look. */
  due(): boolean;
  /** One look: answers the PRs it added to the worklist. */
  tick(): Promise<string[]>;
  /** The worklist, as work with the id `auto:{key}`, oldest first. @req FR:reactor/sweep-driver/auto.worklist */
  pending(): Work[];
  /** An item started: the cooldown of the PR begins. */
  started(key: string): void;
  /** An item ended for good: done, stopped, or parked. A parked item waits for the PR to change or its park time. */
  ended(key: string, status: 'done' | 'cancelled' | 'gaveup', error?: string): void;
  /** The parked PRs. @req FR:reactor/sweep-driver/park */
  parked?(): Parked[];
}

/** The id of the worklist item of a PR. */
export const autoId = (key: string) => `auto:${key}`;

/** The last start, and of a parked item: the board time, when it parked, how often in a row, and why. */
interface Mark { at?: number; parked?: string; parkedAt?: number; level?: number; error?: string }

/** The waits of a parked item: 1 hour, then 4 hours, then once a day. @req FR:reactor/sweep-driver/park */
export const PARK_MS = [60 * 60_000, 4 * 60 * 60_000, 24 * 60 * 60_000];
const parkWait = (level = 0) => PARK_MS[Math.min(level, PARK_MS.length - 1)]!;

/**
 * @req FR:reactor/sweep-driver/auto.tick
 * @req FR:reactor/sweep-driver/auto.worklist
 * @req FR:reactor/sweep-driver/auto.map
 * @req FR:reactor/sweep-driver/auto.changed
 * @req FR:reactor/sweep-driver/auto.dedupe
 * @req FR:reactor/sweep-driver/auto.cooldown
 * @req FR:reactor/sweep-driver/auto.retries
 * @req FR:reactor/sweep-driver/auto.audit
 * @req FR:reactor/sweep-driver/switch.state.pause
 */
export function createScheduler(d: SchedulerDeps): Scheduler {
  const marks = new Map<string, Mark>();
  const items = new Map<string, Work>();
  const lc = (k: string) => k.toLowerCase();
  let last: number | undefined;
  const updatedOf = (key: string) => d.board()?.rows.find((r) => lc(`${r.repo}#${r.number}`) === lc(key))?.detail?.updatedAt;
  return {
    due: () => last === undefined || d.now() - last >= autoMs(d.values()),
    async tick() {
      last = d.now();
      // Off empties the worklist; a pause keeps it for Resume.
      if (!isOn(d.values())) { items.clear(); return []; }
      if (d.paused()) return [];
      const rows = d.board()?.rows ?? [];
      const want = new Map<string, { kind: AutoKind; group: GroupId; updatedAt?: string }>();
      for (const r of rows) {
        // The group names the action; a PR in a session gets none. @req FR:reactor/sweep-driver/auto.map
        const kind = r.group ? AUTO_ACTION[r.group] : undefined;
        if (kind && !r.detail?.agent) want.set(lc(`${r.repo}#${r.number}`), { kind, group: r.group!, ...(r.detail?.updatedAt ? { updatedAt: r.detail.updatedAt } : {}) });
      }
      // A PR off the board drops its mark. @req FR:reactor/sweep-driver/memory.caps
      if (rows.length) { const on = new Set(rows.map((r) => lc(`${r.repo}#${r.number}`))); for (const k of marks.keys()) if (!on.has(k)) marks.delete(k); }
      // An item whose PR no longer needs its action leaves the worklist.
      for (const [k, w] of items) if (want.get(lc(w.key))?.kind !== w.kind) items.delete(k);
      const out: string[] = [];
      for (const r of rows) {
        const key = `${r.repo}#${r.number}`;
        const w = want.get(lc(key));
        if (!w || items.has(lc(key)) || d.busy(key)) continue;
        // A Needs Autopilot PR that did not change since its last run has nothing new. @req FR:reactor/sweep-driver/auto.changed
        if (ON_CHANGE.has(w.group)) {
          const ran = d.lastRun?.(key);
          if (ran && !(Date.parse(w.updatedAt ?? '') > Date.parse(ran))) continue;
        }
        const m = marks.get(lc(key));
        if (m?.at !== undefined && d.now() - m.at < COOLDOWN_MS) continue;
        // A parked item waits for the PR to change or its park time. @req FR:reactor/sweep-driver/auto.retries @req FR:reactor/sweep-driver/park
        if (m?.parked !== undefined && m.parked === (w.updatedAt ?? '') && d.now() - (m.parkedAt ?? 0) < parkWait(m.level)) continue;
        try {
          const p = await d.plan(key, w.kind);
          items.set(lc(key), { id: autoId(key), key, kind: w.kind, repoClass: p.repoClass, ...(p.command ? { command: p.command } : {}), at: new Date(d.now()).toISOString() });
          d.log('driver.auto', { key, kind: w.kind, group: w.group });
          out.push(key);
        } catch (e) {
          d.log('driver.failure', { key, error: e instanceof Error ? e.message : String(e) });
        }
      }
      return out;
    },
    pending: () => [...items.values()].sort((a, b) => a.at.localeCompare(b.at)),
    started(key) { marks.set(lc(key), { ...marks.get(lc(key)), at: d.now() }); },
    ended(key, status, error) {
      items.delete(lc(key));
      const m = marks.get(lc(key)) ?? {};
      if (status === 'gaveup') marks.set(lc(key), { ...m, parked: updatedOf(key) ?? '', parkedAt: d.now(), level: m.parked !== undefined ? (m.level ?? 0) + 1 : 0, ...(error ? { error } : {}) });
      else { delete m.parked; delete m.parkedAt; delete m.level; delete m.error; marks.set(lc(key), m); }
    },
    parked() {
      const out: Parked[] = [];
      for (const [k, m] of marks) if (m.parked !== undefined && m.parkedAt !== undefined) out.push({ key: k, at: new Date(m.parkedAt).toISOString(), retryAt: new Date(m.parkedAt + parkWait(m.level)).toISOString(), ...(m.error ? { error: m.error } : {}) });
      return out.sort((a, b) => a.at.localeCompare(b.at));
    },
  };
}
