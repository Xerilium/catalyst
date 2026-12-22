/**
 * Queued for AI is the one home of all the work Reactor does or will do. This puts each PR Reactor holds there, with its subgroup,
 * and flags a My WIP row that has no run of Reactor.
 * @req FR:reactor/queue/groups.pending.reactor
 * @req FR:reactor/queue/groups.pending.sub
 */
import { QUEUED_SUBS, approvedClean, waitOf, type QueueList, type QueuedSub } from '@xerilium/catalyst-queue/schema';

/** One piece of work Reactor does or will do on a PR. */
export interface ReactorWork { key: string; sub?: QueuedSub; kind?: string; why?: string; rank?: number; origin?: 'asked' | 'auto'; autopilot?: boolean; approved?: boolean; /** True when the PR starts only after a change outside Reactor. */ idle?: boolean; /** An author reply the owner must decide: the reason. */ escalate?: string }

/** The groups that already ask the owner or hold the PR apart: a parked PR does not move out of them. */
const NOT_DECIDED = new Set<string | undefined>(['decision', 'pinned', 'snoozed', 'paused', 'my-wip', 'waiting-wip', 'draft-review', 'pending']);

export const WIP_NOTE = 'WIP label, no Reactor run';

export function withReactorWork(list: QueueList, work: ReactorWork[]): QueueList {
  // One subgroup for a PR: the first in the order of the subgroups wins.
  const best = new Map<string, ReactorWork>();
  const escalated = new Map<string, string>();
  for (const w of work) {
    const k = w.key.toLowerCase();
    if (w.escalate) { escalated.set(k, w.escalate); continue; }
    const have = best.get(k);
    if (!w.sub || (have?.sub && QUEUED_SUBS.indexOf(w.sub) >= QUEUED_SUBS.indexOf(have.sub))) continue;
    best.set(k, w);
  }
  let changed = false;
  const queued = (r: QueueList['rows'][number], q: NonNullable<NonNullable<QueueList['rows'][number]['detail']>['queued']>) => {
    changed = true;
    return { ...r, group: 'pending' as const, detail: { ...(r.detail ?? {}), queued: q } as NonNullable<typeof r.detail> };
  };
  const rows = list.rows.map((r) => {
    const key = `${r.repo}#${r.number}`.toLowerCase();
    const w = best.get(key);
    // An author reply the AI cannot handle, or handled with no answer, goes to Needs decision, so the owner never misses it. @req FR:reactor/queue/groups.changes.replied
    const why = escalated.get(key);
    if (!w && r.detail?.authorReplied && r.group === 'changes') { changed = true; return { ...r, group: 'decision' as const, detail: { ...(r.detail ?? {}), ask: why ?? 'The author replied and nobody answered.', tag: 'Decide' } as NonNullable<typeof r.detail> }; }
    // An Autopilot PR that waits on a reviewer, and that Reactor starts nothing on, waits on others. @req FR:reactor/queue/groups.others.review
    if (r.group === 'sweep' && r.detail?.waitingReview && (!w || w.idle)) { changed = true; return { ...r, group: 'waiting-review' as const }; }
    // A parked or gave-up PR is the owner's: Needs decision, with a precise question. @req FR:reactor/sweep-driver/queue.waiting.gone
    if (!w && why && !NOT_DECIDED.has(r.group)) { changed = true; return { ...r, group: 'decision' as const, detail: { ...(r.detail ?? {}), ask: why, tag: 'Decide' } as NonNullable<typeof r.detail> }; }
    // Reactor's own agents add the WIP label: a PR with the label that Reactor holds shows in Queued for AI > WIP. @req FR:reactor/queue/groups.pending.wip
    if (w) return queued(r, { sub: r.detail?.wip ? 'wip' : w.sub!, ...(w.kind ? { kind: w.kind } : {}), ...(w.why ? { why: w.why } : {}), ...(w.idle ? { idle: true } : {}), ...(w.rank ? { rank: w.rank } : {}), ...(w.origin ? { origin: w.origin } : {}), ...(w.autopilot || r.group === 'sweep' ? { autopilot: true, approved: approvedClean(r) } : {}) });
    // An Autopilot PR that Reactor holds no work on yet waits in Queued for AI, with what it waits for. @req FR:reactor/queue/groups.pending.autopilot
    if (r.group === 'sweep') { const wt = waitOf(r); return queued(r, { sub: wt.sub, why: wt.why, idle: true, origin: 'auto', autopilot: true, approved: approvedClean(r) }); }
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
