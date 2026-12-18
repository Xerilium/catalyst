/**
 * The status planner: it finds the rows whose label is stale and hands the driver an `update-status` work for each, once per cooldown.
 */
import { parentOf, type QueueList, type QueueRow } from '@xerilium/catalyst-queue/schema';
import { trim } from './memory';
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
}

/**
 * A row that Reactor updates by itself: its label is stale, it has no Autopilot label, and it is not a draft.
 * @req FR:reactor/sweep-driver/status.run
 */
export function wantsStatus(r: QueueRow): boolean {
  if (!r.stale || !r.group) return false;
  if (parentOf(r.group) === 'grp-autopilot' || r.group === 'paused' || r.group.endsWith('-draft') || r.detail?.draft) return false;
  return true;
}

/**
 * @req FR:reactor/sweep-driver/status.run
 * @req FR:reactor/sweep-driver/status.cooldown
 */
export function createStatusPlanner({ board, catalyst, now = Date.now }: StatusPlannerDeps): StatusPlanner {
  const last = new Map<string, number>();
  return {
    pending() {
      const list = board();
      if (!list) return [];
      return list.rows.filter((r) => wantsStatus(r) && catalyst(r.repo) === true).flatMap((r) => {
        const key = `${r.repo}#${r.number}`;
        const at = last.get(key.toLowerCase());
        if (at !== undefined && now() - at < STATUS_COOLDOWN_MS) return [];
        return [{ id: `status:${key}`, key, kind: 'update-status' as const, repoClass: 'catalyst' as const, at: list.at }];
      });
    },
    // Only the last PRs keep their cooldown. @req FR:reactor/sweep-driver/memory.caps
    started(key) { last.delete(key.toLowerCase()); last.set(key.toLowerCase(), now()); trim(last, 2000); },
  };
}
