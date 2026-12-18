/**
 * Auto-sweep: the background sweeps. On an interval it queues a sweep for each PR that needs AI action; the driver runs it like any request.
 */
import type { DispatchRequest, QueueList } from '@xerilium/catalyst-queue/schema';
import { isOn } from './driver';

/** The least time between two sweeps the scheduler queues for one PR. @req FR:reactor/sweep-driver/auto.cooldown */
export const COOLDOWN_MS = 60 * 60_000;

/** The interval of the looks: `queue.agent.autoMin`, 1 to 120 minutes, default 10. @req FR:reactor/sweep-driver/auto.tick */
export function autoMs(values: Record<string, string>): number {
  const v = values['queue.agent.autoMin']?.trim();
  const n = Number(v);
  return (v && Number.isInteger(n) && n >= 1 && n <= 120 ? n : 10) * 60_000;
}

export interface SchedulerDeps {
  values: () => Record<string, string>;
  /** True while the owner or the breaker paused Auto-sweep. */
  paused: () => boolean;
  /** The last board read, with no new read. */
  board: () => QueueList | undefined;
  /** True while the PR has an open request or a live run. */
  busy: (key: string) => boolean;
  /** Queues a sweep the way a click does, and answers the request id. */
  sweep: (key: string) => Promise<string | undefined>;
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

/** The last sweep the scheduler queued for one PR. */
interface Mark { at: number; request?: string; updatedAt?: string }

/**
 * @req FR:reactor/sweep-driver/auto.tick
 * @req FR:reactor/sweep-driver/auto.needs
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
      const out: string[] = [];
      for (const r of d.board()?.rows ?? []) {
        // Pending sweep: an Autopilot PR that no session works on. @req FR:reactor/sweep-driver/auto.needs
        if (r.group !== 'sweep') continue;
        const key = `${r.repo}#${r.number}`;
        if (d.busy(key)) continue;
        const m = marks.get(key);
        if (m && d.now() - m.at < COOLDOWN_MS) continue;
        // A sweep that used its tries waits for the PR to change. @req FR:reactor/sweep-driver/auto.retries
        if (m?.request && d.status(m.request) === 'failed' && m.updatedAt === r.detail?.updatedAt) continue;
        try {
          const request = await d.sweep(key);
          marks.set(key, { at: d.now(), ...(request ? { request } : {}), ...(r.detail?.updatedAt ? { updatedAt: r.detail.updatedAt } : {}) });
          d.log('driver.auto', { key, ...(request ? { request } : {}), reason: 'Pending sweep' });
          out.push(key);
        } catch (e) {
          d.log('driver.failure', { key, error: e instanceof Error ? e.message : String(e) });
        }
      }
      return out;
    },
  };
}
