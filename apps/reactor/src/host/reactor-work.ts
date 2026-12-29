/**
 * Queued for AI is the one home of all the work Reactor does or will do. This puts each PR Reactor holds there, with its subgroup,
 * and flags a My WIP row that has no run of Reactor.
 * @req FR:reactor/queue/groups.pending.reactor
 * @req FR:reactor/queue/groups.pending.sub
 */
import { QUEUED_SUBS, approvedClean, type QueueList, type QueuedSub } from '@xerilium/catalyst-queue/schema';
import { isAutopilotRow } from '@xerilium/catalyst-queue/need';

/** One piece of work Reactor does or will do on a PR. */
export interface ReactorWork { key: string; sub?: QueuedSub; kind?: string; why?: string; rank?: number; origin?: 'asked' | 'auto'; since?: string; nextReason?: 'request' | 'pinned' | 'blocker' | 'priority' | 'waited'; autopilot?: boolean; /** Where a PR with no work belongs: a Waiting group with its gate, or the owner with the cause. @req FR:reactor/queue/groups.sweep */ merge?: boolean; /** The gate a PR in Refreshing PR status waits on, shown on the row. */ gate?: string; place?: { group: 'waiting-review' | 'decision' | 'draft-review'; gate?: string; cause?: string }; approved?: boolean; /** An author reply the owner must decide: the reason. */ escalate?: string }

/** The groups that already ask the owner or hold the PR apart: a parked PR does not move out of them. */
const NOT_DECIDED = new Set<string | undefined>(['decision', 'pinned', 'snoozed', 'paused', 'my-wip', 'waiting-wip', 'draft-review', 'pending']);

export const WIP_NOTE = 'WIP label, no Reactor run';

export function withReactorWork(list: QueueList, work: ReactorWork[]): QueueList {
  // One subgroup for a PR: the first in the order of the subgroups wins.
  const best = new Map<string, ReactorWork>();
  const placed = new Map<string, ReactorWork>();
  for (const w of work) {
    const k = w.key.toLowerCase();
    const have = best.get(k);
    if (w.place && !w.sub) { placed.set(k, w); continue; }
    if (!w.sub || (have?.sub && QUEUED_SUBS.indexOf(w.sub) >= QUEUED_SUBS.indexOf(have.sub))) continue;
    best.set(k, w);
  }
  let changed = false;
  const queued = (r: QueueList['rows'][number], q: NonNullable<NonNullable<QueueList['rows'][number]['detail']>['queued']>, gate?: string) => {
    changed = true;
    return { ...r, group: 'pending' as const, detail: { ...(r.detail ?? {}), ...(gate ? { gate } : {}), queued: q } as NonNullable<typeof r.detail> };
  };
  const rows = list.rows.map((r) => {
    const key = `${r.repo}#${r.number}`.toLowerCase();
    const w = best.get(key);
    // An Autopilot PR that waits on a reviewer, and that Reactor starts nothing on, waits on others. @req FR:reactor/queue/groups.others.review
    const p = !w ? placed.get(key)?.place : undefined;
    if (p) { changed = true; return { ...r, group: p.group, detail: { ...(r.detail ?? {}), ...(p.gate ? { gate: p.gate } : {}), held: p.cause ?? p.gate } as NonNullable<typeof r.detail> }; }
    // Reactor's own agents add the WIP label: a PR with the label that Reactor holds shows in Queued for AI > WIP. @req FR:reactor/queue/groups.pending.wip
    if (w) return queued(r, { sub: r.detail?.wip ? 'wip' : w.sub!, ...(w.merge ? { merge: true } : {}), ...(w.kind ? { kind: w.kind } : {}), ...(w.why ? { why: w.why } : {}), ...(w.rank ? { rank: w.rank } : {}), ...(w.origin ? { origin: w.origin } : {}), ...(w.since ? { since: w.since } : {}), ...(w.nextReason ? { nextReason: w.nextReason } : {}), ...(w.autopilot || isAutopilotRow(r) ? { autopilot: true, approved: approvedClean(r) } : {}) }, w.gate);
    // The WIP label of the owner's PR with no run of Reactor and no agent session: the row says why it stays. @req FR:reactor/queue/groups.pending.reactor
    if (r.group === 'my-wip' && r.detail?.wip && !r.detail.agent) { changed = true; return { ...r, detail: { ...(r.detail ?? {}), wipNote: WIP_NOTE } as NonNullable<typeof r.detail> }; }
    return r;
  });
  // The rows of Queued for AI go in processing order: the ranked ones first by rank, the rest after in their place. @req FR:reactor/sweep-driver/queue.rank
  if (changed) {
    const slots = rows.map((r, i) => (r.group === 'pending' ? i : -1)).filter((i) => i >= 0);
    const sorted = slots.map((i) => rows[i]!).sort((a, b) => (a.detail?.queued?.rank ?? Infinity) - (b.detail?.queued?.rank ?? Infinity));
    slots.forEach((i, n) => { rows[i] = sorted[n]!; });
  }
  return changed ? { ...list, rows } : list;
}
