/**
 * The status planner: it finds the rows whose label is stale and hands the driver an `update-status` work for each, once per cooldown.
 */
import { type QueueList, type QueueRow } from '@xerilium/catalyst-queue/schema';
import { isAutopilotRow } from '@xerilium/catalyst-queue/need';
import { trim } from './memory';
import { changedSince, type HandledMark } from './handled';
import type { Work } from './executor';

/** The least time between two status updates of one PR. @req FR:reactor/sweep-driver/status.cooldown */
export const STATUS_COOLDOWN_MS = 60 * 60_000;

export interface StatusPlannerDeps {
  board: () => QueueList | undefined;
  /** True when the repo has a Catalyst config; undefined while not known. */
  catalyst: (repo: string) => boolean | undefined;
  now?: () => number;
}

export interface StatusPlanner {
  pending(): Work[];
  started(key: string): void;
  /** A new board read: sets the baseline of each update that has none. @req FR:reactor/sweep-driver/auto.handled.baseline */
  observe?(): void;
}

/**
 * A row that Reactor updates by itself: its label is stale, it has no Autopilot label, and it is not a draft.
 * @req FR:reactor/sweep-driver/status.run
 */
export function wantsStatus(r: QueueRow): boolean {
  if (!r.stale || !r.group) return false;
  if (isAutopilotRow(r) || r.group === 'my-wip' || r.group === 'waiting-wip' || r.group === 'paused' || r.group.endsWith('-draft') || r.detail?.draft) return false;
  return true;
}

/**
 * @req FR:reactor/sweep-driver/status.run
 * @req FR:reactor/sweep-driver/status.cooldown
 * @req FR:reactor/sweep-driver/status.changed
 */
export function createStatusPlanner({ board, catalyst, now = Date.now }: StatusPlannerDeps): StatusPlanner {
  const last = new Map<string, HandledMark>();
  return {
    pending() {
      const list = board();
      if (!list) return [];
      const boardAt = Date.parse(list.at) || now();
      return list.rows.filter((r) => wantsStatus(r) && catalyst(r.repo) === true).flatMap((r) => {
        const key = `${r.repo}#${r.number}`;
        const m = last.get(key.toLowerCase());
        // A label still stale after an update runs again only once the PR changed. @req FR:reactor/sweep-driver/status.changed
        if (m !== undefined) { const c = changedSince(m, r, boardAt); if (c.mark) last.set(key.toLowerCase(), c.mark); if (!c.changed) return []; }
        if (m !== undefined && now() - m.end < STATUS_COOLDOWN_MS) return [];
        return [{ id: `status:${key}`, key, kind: 'update-status' as const, repoClass: 'catalyst' as const, at: list.at }];
      });
    },
    // Only the last PRs keep their cooldown. @req FR:reactor/sweep-driver/memory.caps
    observe() {
      const list = board();
      if (!list) return;
      const boardAt = Date.parse(list.at) || now();
      for (const r of list.rows) { const k = `${r.repo}#${r.number}`.toLowerCase(); const m = last.get(k); if (m && m.fp === undefined) { const c = changedSince(m, r, boardAt); if (c.mark) last.set(k, c.mark); } }
    },
    started(key) { last.delete(key.toLowerCase()); last.set(key.toLowerCase(), { end: now() }); trim(last, 2000); },
  };
}
