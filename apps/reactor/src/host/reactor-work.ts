/**
 * Queued for AI is the one home of all the work Reactor does or will do. This puts each PR Reactor holds there, with its subgroup,
 * and flags a Sweep in progress row that has no run of Reactor.
 * @req FR:reactor/queue/groups.pending.reactor
 * @req FR:reactor/queue/groups.pending.sub
 */
import { QUEUED_SUBS, type QueueList, type QueuedSub } from '@xerilium/catalyst-queue/schema';

/** One piece of work Reactor does or will do on a PR. */
export interface ReactorWork { key: string; sub: QueuedSub; kind?: string; why?: string }

export const WIP_NOTE = 'WIP label, no Reactor run';

export function withReactorWork(list: QueueList, work: ReactorWork[]): QueueList {
  // One subgroup for a PR: the first in the order of the subgroups wins.
  const best = new Map<string, ReactorWork>();
  for (const w of work) {
    const k = w.key.toLowerCase();
    const have = best.get(k);
    if (!have || QUEUED_SUBS.indexOf(w.sub) < QUEUED_SUBS.indexOf(have.sub)) best.set(k, w);
  }
  let changed = false;
  const rows = list.rows.map((r) => {
    const w = best.get(`${r.repo}#${r.number}`.toLowerCase());
    if (w) {
      changed = true;
      return { ...r, group: 'pending' as const, detail: { ...(r.detail ?? {}), queued: { sub: w.sub, ...(w.kind ? { kind: w.kind } : {}), ...(w.why ? { why: w.why } : {}) } } as NonNullable<typeof r.detail> };
    }
    // A WIP label with no run of Reactor and no agent session is no work in progress.
    if (r.group === 'sweep-active' && !r.detail?.agent) { changed = true; return { ...r, detail: { ...(r.detail ?? {}), wipNote: WIP_NOTE } as NonNullable<typeof r.detail> }; }
    return r;
  });
  return changed ? { ...list, rows } : list;
}
