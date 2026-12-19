/**
 * Auto-sweep: the background sweeps. On an interval it looks at each repo, and when a PR of the repo changed, it adds ONE repo-level sweep to its worklist; the driver starts each item with no request.
 * It never adds an item for a single PR.
 */
import { readFileSync } from 'node:fs';
import type { DispatchRequest, GroupId, QueueList } from '@xerilium/catalyst-queue/schema';
import { writeAtomic } from '../actions';
import { activityOf, changedSince, type HandledMark } from './handled';
import { trim } from './memory';
import type { Work } from './executor';
import type { Parked } from './types';
import { AUTO_MIN_DEFAULT } from '@xerilium/catalyst-queue/settings';
import { isOn } from './driver';

/**
 * The groups whose PRs count toward the look at their repo; no other group does.
 * @req FR:reactor/sweep-driver/auto.map
 */
export const AUTO_GROUPS: ReadonlySet<GroupId> = new Set<GroupId>(['unreviewed', 'autopilot-approved', 'autopilot-attention', 'autopilot', 'autopilot-draft', 'sweep']);
/** The groups whose PR gets a mark at first sight, so a sweep waits for a change. @req FR:reactor/sweep-driver/auto.changed.first */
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
  /** True while the repo, or one of its PRs, has an open request or a live run. */
  busy: (repo: string) => boolean;
  /** The class and the command of the sweep of a repo. @req FR:reactor/sweep-driver/auto.repo */
  plan: (repo: string, kind: AutoKind) => Promise<{ repoClass: DispatchRequest['repoClass']; command?: string }>;
  /** The end of the last finished run of the PR, ISO 8601, or undefined. @req FR:reactor/sweep-driver/auto.handled.fallback */
  lastRun?: (key: string) => string | undefined;
  /** Where the marks persist; none keeps them in memory. @req FR:reactor/sweep-driver/auto.handled.keep */
  file?: string;
  now: () => number;
  log: (event: string, fields: Record<string, unknown>) => void;
}

export type AutoKind = 'sweep';

export interface Scheduler {
  /** True when the interval passed since the last look. */
  due(): boolean;
  /** One look: answers the repos it added to the worklist. */
  tick(): Promise<string[]>;
  /** When the next look is due, in ms since the epoch. @req FR:reactor/sweep-driver/flyout.idle */
  nextAt?(): number;
  /** The worklist, as work with the id `auto:{owner/repo}`, oldest first. @req FR:reactor/sweep-driver/auto.worklist */
  pending(): Work[];
  /** An item started: the cooldown of the PR begins. */
  started(key: string): void;
  /** An item ended for good: done, stopped, or parked. A parked item waits for the PR to change or its park time. */
  ended(key: string, status: 'done' | 'cancelled' | 'gaveup', error?: string): void;
  /** The parked PRs. @req FR:reactor/sweep-driver/park */
  parked?(): Parked[];
  /** A run ended done: the mark of its PR starts now, and a repo key marks every PR of the repo. @req FR:reactor/sweep-driver/auto.handled.any */
  handled?(key: string): void;
  /** A new board read: sets the baseline of each mark that has none. @req FR:reactor/sweep-driver/auto.handled.baseline */
  observe?(): void;
}

/** The id of the worklist item of a PR. */
export const autoId = (key: string) => `auto:${key}`;

/** The last start, and of a parked item: the board time, when it parked, how often in a row, and why. */
interface Mark { at?: number; parked?: string; parkedAt?: number; level?: number; error?: string }
/** The most PRs whose handled mark persists. @req FR:reactor/sweep-driver/auto.handled.keep */
const MAX_HANDLED = 2000;

/** The waits of a parked item: 1 hour, then 4 hours, then once a day. @req FR:reactor/sweep-driver/park */
export const PARK_MS = [60 * 60_000, 4 * 60 * 60_000, 24 * 60 * 60_000];
const parkWait = (level = 0) => PARK_MS[Math.min(level, PARK_MS.length - 1)]!;

/**
 * @req FR:reactor/sweep-driver/auto.tick
 * @req FR:reactor/sweep-driver/auto.worklist
 * @req FR:reactor/sweep-driver/auto.map
 * @req FR:reactor/sweep-driver/auto.handled
 * @req FR:reactor/sweep-driver/auto.handled.keep
 * @req FR:reactor/sweep-driver/auto.handled.fallback
 * @req FR:reactor/sweep-driver/auto.changed.first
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
  // The run that last handled each PR, kept across restarts. @req FR:reactor/sweep-driver/auto.handled.keep
  const handled = new Map<string, HandledMark>();
  if (d.file) { try { const x = JSON.parse(readFileSync(d.file, 'utf8')) as { handled?: Record<string, HandledMark> }; for (const [k, m] of Object.entries(x.handled ?? {})) if (typeof m?.end === 'number') handled.set(k, m); } catch { /* none yet */ } }
  let dirty = false;
  const keep = () => { if (!dirty || !d.file) return; dirty = false; trim(handled, MAX_HANDLED); try { writeAtomic(d.file, { v: 1, handled: Object.fromEntries(handled) }); } catch (e) { d.log('driver.failure', { error: e instanceof Error ? e.message : String(e) }); } };
  const mark = (k: string, m: HandledMark) => { handled.delete(k); handled.set(k, m); dirty = true; };
  /** True when the PR has something new for a run. @req FR:reactor/sweep-driver/auto.handled */
  const fresh = (key: string, r: QueueList['rows'][number], group: GroupId, boardAt: number): boolean => {
    const k = lc(key);
    const m = handled.get(k);
    if (m) { const c = changedSince(m, r, boardAt); if (c.mark) mark(k, c.mark); return c.changed; }
    // A run the registry knows, from before the marks: only an update after its end counts. @req FR:reactor/sweep-driver/auto.handled.fallback
    const ran = d.lastRun?.(key);
    if (ran) return Date.parse(r.detail?.updatedAt ?? '') > Date.parse(ran);
    // A Needs Autopilot PR gets its mark at first sight, and waits for a change. @req FR:reactor/sweep-driver/auto.changed.first
    if (ON_CHANGE.has(group)) { const upd = r.detail?.updatedAt; mark(k, { end: d.now(), fp: activityOf(r) ?? '', ...(upd ? { upd } : {}) }); return false; }
    return true;
  };
  let last: number | undefined;
  const latest = (rows: QueueList['rows']) => rows.map((r) => r.detail?.updatedAt ?? '').sort().at(-1) ?? '';
  const updatedOf = (repo: string) => latest((d.board()?.rows ?? []).filter((r) => lc(r.repo) === lc(repo)));
  return {
    nextAt: () => (last === undefined ? d.now() : last + autoMs(d.values())),
    due: () => last === undefined || d.now() - last >= autoMs(d.values()),
    async tick() {
      last = d.now();
      // Off empties the worklist; a pause keeps it for Resume.
      if (!isOn(d.values())) { items.clear(); return []; }
      if (d.paused()) return [];
      const rows = d.board()?.rows ?? [];
      const prKey = (r: QueueList['rows'][number]) => `${r.repo}#${r.number}`;
      // The PRs of each repo that count toward its look. A PR in a session counts for none. @req FR:reactor/sweep-driver/auto.map
      const repos = new Map<string, { repo: string; rows: QueueList['rows'] }>();
      for (const r of rows) {
        if (!r.group || !AUTO_GROUPS.has(r.group) || r.detail?.agent) continue;
        const e = repos.get(lc(r.repo)) ?? { repo: r.repo, rows: [] };
        e.rows.push(r);
        repos.set(lc(r.repo), e);
      }
      // A PR off the board drops its marks. @req FR:reactor/sweep-driver/memory.caps @req FR:reactor/sweep-driver/auto.handled.keep
      if (rows.length) { const on = new Set(rows.map((r) => lc(prKey(r)))); for (const k of handled.keys()) if (!on.has(k)) { handled.delete(k); dirty = true; } const known = new Set(rows.map((r) => lc(r.repo))); for (const k of marks.keys()) if (!known.has(k)) marks.delete(k); }
      const boardAt = Date.parse(d.board()?.at ?? '') || d.now();
      // An item whose repo no longer has a PR that counts leaves the worklist.
      for (const k of items.keys()) if (!repos.has(k)) items.delete(k);
      const out: string[] = [];
      for (const [k, e] of repos) {
        if (items.has(k) || d.busy(e.repo)) continue;
        // One look at the repo: any PR with a change since the run that handled it. @req FR:reactor/sweep-driver/auto.repo @req FR:reactor/sweep-driver/auto.handled
        let changed = false;
        for (const r of e.rows) if (fresh(prKey(r), r, r.group!, boardAt)) changed = true;
        if (!changed) continue;
        const m = marks.get(k);
        if (m?.at !== undefined && d.now() - m.at < COOLDOWN_MS) continue;
        // A parked item waits for a change in the repo or its park time. @req FR:reactor/sweep-driver/auto.retries @req FR:reactor/sweep-driver/park
        const upd = latest(e.rows);
        if (m?.parked !== undefined && m.parked === upd && d.now() - (m.parkedAt ?? 0) < parkWait(m.level)) continue;
        try {
          const p = await d.plan(e.repo, 'sweep');
          items.set(k, { id: autoId(e.repo), key: e.repo, kind: 'sweep', repoClass: p.repoClass, ...(p.command ? { command: p.command } : {}), at: new Date(d.now()).toISOString() });
          d.log('driver.auto', { key: e.repo, kind: 'sweep', group: 'repo', prs: e.rows.length });
          out.push(e.repo);
        } catch (err) {
          d.log('driver.failure', { key: e.repo, error: err instanceof Error ? err.message : String(err) });
        }
      }
      keep();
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
    handled(key) {
      // A repo sweep handled every PR of the repo. @req FR:reactor/sweep-driver/auto.handled.any
      if (!key.includes('#')) { for (const r of d.board()?.rows ?? []) if (lc(r.repo) === lc(key)) mark(lc(`${r.repo}#${r.number}`), { end: d.now() }); }
      else mark(lc(key), { end: d.now() });
      keep();
    },
    observe() {
      const list = d.board();
      if (!list) return;
      const boardAt = Date.parse(list.at) || d.now();
      for (const r of list.rows) { const k = lc(`${r.repo}#${r.number}`); const m = handled.get(k); if (m && m.fp === undefined) { const c = changedSince(m, r, boardAt); if (c.mark) mark(k, c.mark); } }
      keep();
    },
    parked() {
      const out: Parked[] = [];
      for (const [k, m] of marks) if (m.parked !== undefined && m.parkedAt !== undefined) out.push({ key: k, at: new Date(m.parkedAt).toISOString(), retryAt: new Date(m.parkedAt + parkWait(m.level)).toISOString(), ...(m.error ? { error: m.error } : {}) });
      return out.sort((a, b) => a.at.localeCompare(b.at));
    },
  };
}
