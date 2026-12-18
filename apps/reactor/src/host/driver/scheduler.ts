/**
 * Auto-sweep: the background actions. On an interval it queues the AI action of each PR that needs one; the driver runs it like any request.
 */
import type { DispatchRequest, GroupId, QueueList } from '@xerilium/catalyst-queue/schema';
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
  /** Queues an action the way a click does, and answers the request id. */
  queue: (key: string, kind: 'review' | 'sweep') => Promise<string | undefined>;
  /** True while a queued request waits to start. */
  waiting: () => boolean;
  /** The start of the last run of the PR, ISO 8601, or undefined. @req FR:reactor/sweep-driver/auto.changed */
  lastRun?: (key: string) => string | undefined;
  /** The status of a request, or undefined when it is gone. */
  status: (id: string) => DispatchRequest['status'] | undefined;
  now: () => number;
  log: (event: string, fields: Record<string, unknown>) => void;
}

export interface Scheduler {
  /** True when the interval passed since the last look. */
  due(): boolean;
  /** One look: answers the PRs it queued. */
  tick(): Promise<string[]>;
}

/** The last action the scheduler queued for one PR. */
interface Mark { at: number; request?: string; updatedAt?: string }

/**
 * @req FR:reactor/sweep-driver/auto.tick
 * @req FR:reactor/sweep-driver/auto.map
 * @req FR:reactor/sweep-driver/auto.drain
 * @req FR:reactor/sweep-driver/auto.changed
 * @req FR:reactor/sweep-driver/auto.dedupe
 * @req FR:reactor/sweep-driver/auto.cooldown
 * @req FR:reactor/sweep-driver/auto.retries
 * @req FR:reactor/sweep-driver/auto.governor
 * @req FR:reactor/sweep-driver/auto.audit
 * @req FR:reactor/sweep-driver/switch.state.pause
 */
export function createScheduler(d: SchedulerDeps): Scheduler {
  const marks = new Map<string, Mark>();
  let last: number | undefined;
  return {
    due: () => last === undefined || d.now() - last >= autoMs(d.values()),
    async tick() {
      last = d.now();
      if (!isOn(d.values()) || d.paused()) return [];
      // The queue drains first, so it never goes stale. @req FR:reactor/sweep-driver/auto.drain
      if (d.waiting()) return [];
      const out: string[] = [];
      for (const r of d.board()?.rows ?? []) {
        // The group names the action; a PR in a session gets none. @req FR:reactor/sweep-driver/auto.map
        const kind = r.group ? AUTO_ACTION[r.group] : undefined;
        if (!kind || r.detail?.agent) continue;
        const key = `${r.repo}#${r.number}`;
        if (d.busy(key)) continue;
        // A Needs Autopilot PR that did not change since its last run has nothing new. @req FR:reactor/sweep-driver/auto.changed
        if (ON_CHANGE.has(r.group!)) {
          const ran = d.lastRun?.(key);
          if (ran && !(Date.parse(r.detail?.updatedAt ?? '') > Date.parse(ran))) continue;
        }
        const m = marks.get(key);
        if (m && d.now() - m.at < COOLDOWN_MS) continue;
        // A parked action waits for the PR to change. @req FR:reactor/sweep-driver/auto.retries
        if (m?.request && d.status(m.request) === 'failed' && m.updatedAt === r.detail?.updatedAt) continue;
        try {
          const request = await d.queue(key, kind);
          marks.set(key, { at: d.now(), ...(request ? { request } : {}), ...(r.detail?.updatedAt ? { updatedAt: r.detail.updatedAt } : {}) });
          d.log('driver.auto', { key, kind, group: r.group, ...(request ? { request } : {}) });
          out.push(key);
        } catch (e) {
          d.log('driver.failure', { key, error: e instanceof Error ? e.message : String(e) });
        }
      }
      return out;
    },
  };
}
